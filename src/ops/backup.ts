import { execFile, spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, pbkdf2 as derive, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import pg from "pg";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { q, q1, pool, type Queryable } from "@/lib/db";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { log, redact } from "@/lib/log";
import { assetPath, assetRoot } from "@/media/storage";
import { clear, raise } from "./alerts";
import { putFile, removeFile, tryStore, type Store } from "./s3";

/**
 * Nightly backup of the whole database and all files, in one encrypted file that also opens without Torch (scripts/restore.sh).
 * "ok" means more than "a file was written": the file was read back and opened with the recovery key, and nothing was different.
 * "restored" means it was put into an empty database and every table had the same rows with the same content.
 */
const pbkdf2 = promisify(derive), ROUNDS = 200_000, LIMIT = 30 * 60_000;
/** Inside the storage folder: a disk of the hosting provider may hold only that folder. Its name can never be a storage key. */
export const backupDir = () => path.join(assetRoot(), ".backups");

// ---- settings ------------------------------------------------------------------------------------------
type Away = { endpoint: string; region: string; bucket: string; keyId: string; cipher: string };
type Settings = { cipher: string; saved: boolean; paused?: boolean; away?: Away | null };
const AAD = "system:backup";
const save = (s: Settings) => q(`INSERT INTO system_settings(key, value) VALUES ('backup', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(s)]);
/** The recovery key makes itself, so backups start without anyone doing anything. */
async function settings(): Promise<Settings> {
  const read = async () => (await q1<{ value: Settings }>(`SELECT value FROM system_settings WHERE key='backup'`))?.value;
  const v = await read(); if (v?.cipher) return v;
  // Groups of letters and digits that cannot be mistaken for one another, because a person may have to type them. 160 bits.
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", key = [...randomBytes(32)].map((b) => abc[b % 32]).join("").replace(/(.{4})(?=.)/g, "$1-");
  await q(`INSERT INTO system_settings(key, value) VALUES ('backup', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value || system_settings.value WHERE NOT system_settings.value ? 'cipher'`, [JSON.stringify({ cipher: encryptSecret(key, AAD).ciphertext, saved: false })]);
  return (await read())!;
}
export async function recoveryKey(userId: string) { const s = await settings(); await audit({ actor: `user:${userId}`, action: "backup.key_shown" }); return decryptSecret(s.cipher, AAD); }
export async function keyIsSaved(userId: string) { await save({ ...(await settings()), saved: true }); await audit({ actor: `user:${userId}`, action: "backup.key_saved" }); await clear("backup-key", "You saved the recovery key."); }
export async function resume(userId: string) { await save({ ...(await settings()), paused: false }); await audit({ actor: `user:${userId}`, action: "backup.resumed" }); }
export const AwayInput = z.object({ endpoint: z.string().trim().url("Write the whole address, with https://").max(300), region: z.string().trim().regex(/^[a-z0-9-]{2,40}$/, "Check the region, for example auto or eu-west-1"), bucket: z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, "Check the bucket name"), keyId: z.string().trim().min(8).max(200), secret: z.string().trim().min(8).max(300) }).strict();
export async function setAway(userId: string, raw: unknown) {
  const s = await settings();
  if (raw === null) await save({ ...s, away: null });
  else { const b = AwayInput.parse(raw); try { await tryStore(b); } catch (e) { throw new AppError("STORAGE", `${(e as Error).message}. Nothing was saved.`, 422); } const { secret, ...open } = b; await save({ ...s, away: { ...open, endpoint: b.endpoint.replace(/\/+$/, ""), cipher: encryptSecret(secret, `${AAD}:away`).ciphertext } }); }
  await audit({ actor: `user:${userId}`, action: raw === null ? "backup.away_removed" : "backup.away_saved" });
}
const storeOf = (a: Away): Store => ({ endpoint: a.endpoint, region: a.region, bucket: a.bucket, keyId: a.keyId, secret: decryptSecret(a.cipher, `${AAD}:away`) });

// ---- tools ---------------------------------------------------------------------------------------------
/** The password goes through the environment: a command line can be read by every process on the machine. */
function pgEnv(url: string, database?: string): NodeJS.ProcessEnv {
  const u = new URL(url), p = u.searchParams, e: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: "/nonexistent", LC_ALL: "C", PGHOST: p.get("host") ?? decodeURIComponent(u.hostname), PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: database ?? decodeURIComponent(u.pathname.slice(1)), PGCONNECT_TIMEOUT: "20" };
  if (p.get("sslmode")) e.PGSSLMODE = p.get("sslmode")!; return e as NodeJS.ProcessEnv;
}
/** The program of the same version as the database, when the server has several: an older one refuses, a newer one writes settings an older database does not know. */
async function tool(cmd: string) { const major = Math.floor(Number((await q1<{ v: string }>(`SELECT current_setting('server_version_num') v`))!.v) / 10000), own = `/usr/lib/postgresql/${major}/bin/${cmd}`; return fs.access(own).then(() => own, () => cmd); }
async function run(cmd: string, args: string[], e: NodeJS.ProcessEnv): Promise<string> {
  try { return (await promisify(execFile)(cmd, args, { env: e, timeout: LIMIT, maxBuffer: 64 * 1024 * 1024 })).stdout; }
  catch (x) {
    const err = x as NodeJS.ErrnoException & { stderr?: string }; if (err.code === "ENOENT") throw new Error(`The program ${cmd} is missing on the server`, { cause: x });
    if (/server version mismatch/.test(err.stderr ?? "")) throw new Error("The backup program on the server is older than the database. Update postgresql-client", { cause: x });
    throw new Error(`${cmd}: ${String(redact((err.stderr || err.message).trim().split("\n").at(-1)!)).slice(0, 200)}`, { cause: x });
  }
}
type Print = Record<string, [string, string]>;
/** How many rows every table has, and a sum over the content of all of them. The order of the rows does not matter. */
async function fingerprint(c: Queryable): Promise<Print> {
  const out: Print = {};
  for (const { t } of await q<{ t: string }>(`SELECT c.relname t FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' ORDER BY 1`, [], c)) { const r = await q1<{ n: string; s: string }>(`SELECT count(*)::text n, COALESCE(sum(('x'||substr(md5(x::text),1,15))::bit(60)::bigint),0)::text s FROM public."${t.replace(/"/g, '""')}" x`, [], c); out[t] = [r!.n, r!.s]; }
  return out;
}
export const differs = (a: Print, b: Print) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((t) => a[t]?.join() !== b[t]?.join());
const cipherOf = async (key: string, salt: Buffer) => { const d = await pbkdf2(key, salt, ROUNDS, 48, "sha256"); return [d.subarray(0, 32), d.subarray(32)] as const; };
const watch = (h: ReturnType<typeof createHash>, count?: (n: number) => void) => async function* (src: AsyncIterable<Buffer>) { for await (const b of src) { h.update(b); count?.(b.length); yield b; } };

/** Every file under the storage folder, without the backups themselves. */
async function measure(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0, bytes = 0;
  for (const f of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) { if (dir === assetRoot() && f.name.startsWith(".")) continue; const p = path.join(dir, f.name); if (f.isDirectory()) { const x = await measure(p); files += x.files; bytes += x.bytes; } else if (f.isFile()) { files++; bytes += (await fs.stat(p).catch(() => null))?.size ?? 0; } }
  return { files, bytes };
}
/** Files the database knows of and the worker cannot find. */
async function lost(): Promise<number> {
  let n = 0; for (const a of await q<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE deleted_at IS NULL AND validation_status='VALID'`)) { try { await fs.access(assetPath(a.storage_key)); } catch { n++; } } return n;
}

/** Packs and encrypts, the way `openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt` does. */
async function pack(work: string, out: string, key: string) {
  const salt = randomBytes(8), [k, iv] = await cipherOf(key, salt), plain = createHash("sha256"), sealed = createHash("sha256"); let bytes = 0;
  const tar = spawn("tar", ["-C", work, "-cf", "-", "db.dump", "manifest.json", "-C", assetRoot(), "--exclude=./.*", "--transform=flags=r;s,^\\./,files/,", "."], { env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "pipe"], timeout: LIMIT }); let said = "";
  tar.stderr.on("data", (d) => { said = (said + String(d)).slice(-500); });
  const ended = new Promise<number>((done, fail) => { tar.on("error", fail); tar.on("close", (c) => done(c ?? 2)); });
  const body = async function* (src: AsyncIterable<Buffer>) { yield Buffer.concat([Buffer.from("Salted__"), salt]); yield* src; };
  const [code] = await Promise.all([ended, pipeline(tar.stdout, watch(plain), createCipheriv("aes-256-cbc", k, iv), body, watch(sealed, (n) => { bytes += n; }), createWriteStream(out, { mode: 0o600 }))]);
  // 1 means that a file changed or went away while it was read: someone deleted a photo. Anything else is a failure.
  if (code > 1) throw new Error(`The files could not be packed: ${String(redact(said.trim().split("\n").at(-1))).slice(0, 160)}`);
  return { bytes, sha256: sealed.digest("hex"), plain: plain.digest("hex") };
}
/** Opens the finished file with the key a person would use, checks every byte, and takes the database out again. */
async function unpack(file: string, key: string, into: string, want: { plain: string; sha256: string }) {
  const head = Buffer.alloc(16), f = await fs.open(file, "r"); try { await f.read(head, 0, 16, 0); } finally { await f.close(); }
  const [k, iv] = await cipherOf(key, head.subarray(8)), plain = createHash("sha256"), sealed = createHash("sha256").update(head);
  const tar = spawn("tar", ["-C", into, "-xf", "-", "db.dump"], { stdio: ["pipe", "ignore", "ignore"], timeout: LIMIT }), ended = new Promise<number>((done, fail) => { tar.on("error", fail); tar.on("close", (c) => done(c ?? 2)); });
  // tar stops reading at the end mark and may leave the padding after it. That is no fault, but every byte still has to be checked.
  let open = true; tar.stdin.on("error", () => { open = false; }); tar.stdin.on("close", () => { open = false; });
  const feed = async (src: AsyncIterable<Buffer>) => { for await (const b of src) if (open && !tar.stdin.write(b)) await new Promise<void>((go) => { const on = () => { tar.stdin.off("drain", on).off("close", on); go(); }; if (!open) return go(); tar.stdin.on("drain", on).on("close", on); }); if (open) tar.stdin.end(); };
  const [code] = await Promise.all([ended, pipeline(createReadStream(file, { start: 16 }), watch(sealed), createDecipheriv("aes-256-cbc", k, iv), watch(plain), feed)]);
  if (code !== 0 || plain.digest("hex") !== want.plain || sealed.digest("hex") !== want.sha256) throw new Error("The finished backup could not be read back without differences");
}

/** Puts the backup into a new, empty database next to the real one, compares, and removes it again. */
async function rehearse(id: string, dump: string, want: Print): Promise<{ ok: boolean; note: string | null }> {
  const name = `torch_backup_check_${id.replace(/-/g, "").slice(0, 16)}`, url = env().DATABASE_URL;
  try { await pool().query(`CREATE DATABASE ${name} TEMPLATE template0`); } catch (e) { if ((e as { code?: string }).code === "42501") return { ok: false, note: "The database account may not create a test database, so putting it back was not tried" }; throw e; }
  try {
    await q(`UPDATE backups SET scratch_db=$2 WHERE id=$1`, [id, name]);
    // As SQL, because a newer pg_restore sets transaction_timeout, which a database before version 17 refuses. Same as scripts/restore.sh.
    await run("bash", ["-c", `set -o pipefail; "$1" --no-owner --no-privileges -f - "$3" | sed '1,60{/^SET transaction_timeout = 0;$/d}' | "$2" -Xq -v ON_ERROR_STOP=1 -o /dev/null`, "restore", await tool("pg_restore"), await tool("psql"), dump], pgEnv(url, name));
    const u = new URL(url); u.pathname = `/${name}`; const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
    try { const bad = differs(want, await fingerprint(c as unknown as Queryable)); if (bad.length) throw new Error(`Put back into an empty database, ${bad.length} tables were different: ${bad.slice(0, 5).join(", ")}`); } finally { await c.end(); }
    return { ok: true, note: null };
  } finally { await removeCopy(id, name); }
}
/** Only a name this file made and wrote down. */
async function drop(name: string): Promise<boolean> {
  if (!/^torch_backup_check_[0-9a-f]{16}$/.test(name)) return true; let err = "";
  // FORCE is refused while the database's own clean-up works in it. The plain form sends that one away by itself.
  for (const force of [" WITH (FORCE)", "", "", ""]) try { await pool().query(`DROP DATABASE IF EXISTS ${name}${force}`); return true; } catch (e) { err = (e as Error).message; }
  log("warn", "test database not removed", { err }); return false;
}
/** It is forgotten only when it is gone, because it holds a copy of everything. Otherwise the next backup tries again. */
async function removeCopy(id: string, name: string) { if (await drop(name)) await q(`UPDATE backups SET scratch_db=NULL WHERE id=$1`, [id]); }

// ---- one backup ----------------------------------------------------------------------------------------
export type Backup = { id: string; started_at: Date; finished_at: Date | null; status: "running" | "ok" | "failed"; file_name: string | null; bytes: string | null; row_count: string | null; file_count: number | null; lost_files: number | null; restored: boolean; restore_note: string | null; here: boolean; away: boolean; away_note: string | null; problem: string | null };
const HERE = 7, HERE_WITH_AWAY = 2, AWAY = 14, SMALL = 1024 ** 3;
const mb = (n: number) => `${Math.max(1, Math.round(n / 1024 ** 2)).toLocaleString("en")} MB`;

/** What a restart cut off. Its file was never finished and its test database is of no use. */
async function cutOff() {
  await q(`UPDATE backups SET status='failed', finished_at=now(), problem='Torch was restarted during the backup' WHERE status='running' AND started_at < now() - interval '2 hours'`);
  for (const b of await q<{ id: string; scratch_db: string }>(`SELECT id, scratch_db FROM backups WHERE status<>'running' AND scratch_db IS NOT NULL`)) await removeCopy(b.id, b.scratch_db);
}
export async function backUp(o: { rehearse?: boolean } = {}): Promise<Backup> {
  await cutOff();
  const row = await q1<{ id: string }>(`INSERT INTO backups(status) VALUES ('running') ON CONFLICT DO NOTHING RETURNING id`); if (!row) throw new AppError("RUNNING", "A backup is already being made", 409);
  const id = row.id, s = await settings(), dir = backupDir(), work = path.join(dir, `work-${id}`), name = `torch-backup-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "")}Z-${id.slice(0, 8)}.tar.enc`, file = path.join(dir, name);
  try {
    let key: string; try { key = decryptSecret(s.cipher, AAD); } catch (e) { throw new Error("The recovery key cannot be read. Was TOKEN_ENCRYPTION_KEY changed", { cause: e }); }
    await fs.mkdir(work, { recursive: true, mode: 0o700 });
    for (const f of await fs.readdir(dir)) if (f.startsWith("work-") && f !== `work-${id}`) await fs.rm(path.join(dir, f), { recursive: true, force: true });
    const size = Number((await q1<{ n: string }>(`SELECT pg_database_size(current_database())::text n`))!.n), all = await measure(assetRoot()), missing = await lost();
    await room(size * 2 + all.bytes);
    // One moment for everything: the dump and the comparison see the same rows while people go on working.
    const c = await pool().connect(); let print: Print;
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"); const snap = (await c.query<{ s: string }>("SELECT pg_export_snapshot() s")).rows[0]!.s;
      await run(await tool("pg_dump"), ["--format=custom", "--no-owner", "--no-privileges", `--snapshot=${snap}`, `--file=${path.join(work, "db.dump")}`], pgEnv(env().DATABASE_URL)); print = await fingerprint(c); await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; } finally { c.release(); }
    const rows = Object.values(print).reduce((n, [x]) => n + BigInt(x), 0n);
    await fs.writeFile(path.join(work, "manifest.json"), JSON.stringify({ format: 2, made: new Date().toISOString(), files: all.files, tables: print }), { mode: 0o600 });
    const made = await pack(work, `${file}.part`, key), check = path.join(work, "check"); await fs.rm(path.join(work, "db.dump")); await fs.mkdir(check); await unpack(`${file}.part`, key, check, made); await fs.rename(`${file}.part`, file);
    // A big database is put back once a week, a small one every time.
    const again = o.rehearse || size < SMALL || !(await q1(`SELECT 1 FROM backups WHERE restored AND started_at > now() - interval '7 days'`)), tried = again ? await rehearse(id, path.join(check, "db.dump"), print) : { ok: false, note: "Not put back this time. That happens once a week" };
    await q(`UPDATE backups SET file_name=$2, bytes=$3, sha256=$4, row_count=$5, file_count=$6, lost_files=$7, restored=$8, restore_note=$9, here=true, status='ok', finished_at=now() WHERE id=$1`, [id, name, made.bytes, made.sha256, String(rows), all.files, missing, tried.ok, tried.note]);
    let away = false;
    if (s.away) { try { await putFile(storeOf(s.away), name, { file, bytes: made.bytes, sha256: made.sha256 }); away = true; await q(`UPDATE backups SET away=true WHERE id=$1`, [id]); await clear("backup-away", "Backups reach the outside storage again."); } catch (e) { const note = String(redact((e as Error).message)).slice(0, 200); await q(`UPDATE backups SET away_note=$2 WHERE id=$1`, [id, note]); await raise("backup-away", "The backup was made but not copied to the outside storage. Open Settings, Backups and alerts."); } }
    await prune(s, away);
    if (missing) await raise("backup-files", `${missing} ${missing === 1 ? "file is" : "files are"} missing on the server, so the backup does not have ${missing === 1 ? "it" : "them"}.`, 168); else await clear("backup-files", "The backup has every file again.");
    await clear("backup", "The backup works again.");
  } catch (e) {
    const why = String(redact((e as Error).message)).slice(0, 300); log("error", "backup failed", { err: why });
    await fs.rm(`${file}.part`, { force: true }).catch(() => undefined); await fs.rm(file, { force: true }).catch(() => undefined);
    await q(`UPDATE backups SET status='failed', here=false, finished_at=now(), problem=$2 WHERE id=$1`, [id, why]); await raise("backup", "The backup failed. Open Settings, Backups and alerts.");
  } finally { await fs.rm(work, { recursive: true, force: true }).catch(() => undefined); }
  return (await q1<Backup>(`SELECT * FROM backups WHERE id=$1`, [id]))!;
}
/** A backup must never fill the disk that people's uploads need. Older ones give way first, but one always stays. */
async function room(need: number) {
  const free = async () => { const s = await fs.statfs(backupDir()); return s.bavail * s.bsize; }, spare = 200 * 1024 ** 2;
  while ((await free()) < need + spare) {
    const old = await q<{ id: string; file_name: string }>(`SELECT id, file_name FROM backups WHERE here ORDER BY started_at`); if (old.length < 2) throw new Error(`Not enough space on the server: ${mb(need + spare)} needed, ${mb(await free())} free`);
    await fs.rm(path.join(backupDir(), old[0]!.file_name), { force: true }); await q(`UPDATE backups SET here=false WHERE id=$1`, [old[0]!.id]);
  }
}
async function prune(s: Settings, away: boolean) {
  for (const b of await q<{ id: string; file_name: string }>(`SELECT id, file_name FROM backups WHERE here ORDER BY started_at DESC OFFSET $1`, [away ? HERE_WITH_AWAY : HERE])) { await fs.rm(path.join(backupDir(), b.file_name), { force: true }); await q(`UPDATE backups SET here=false WHERE id=$1`, [b.id]); }
  if (away && s.away) for (const b of await q<{ id: string; file_name: string }>(`SELECT id, file_name FROM backups WHERE away ORDER BY started_at DESC OFFSET $1`, [AWAY])) { try { await removeFile(storeOf(s.away), b.file_name); await q(`UPDATE backups SET away=false WHERE id=$1`, [b.id]); } catch (e) { log("warn", "old backup not removed from outside storage", { err: (e as Error).message }); } }
  await q(`DELETE FROM backups WHERE started_at < now() - interval '90 days' AND NOT here AND NOT away`);
}

/** Every half hour. Once a night, at a quiet time; after a failure again an hour later, at most three times a day. */
export async function backupTick(now = new Date()): Promise<"made" | "failed" | null> {
  const s = await settings(); if (s.paused) return null; await cutOff(); if (await q1(`SELECT 1 FROM backups WHERE status='running'`)) return null;
  const r = (await q1<{ good: Date | null; tries: number; last: Date | null }>(`SELECT max(started_at) FILTER (WHERE status='ok') good, count(*) FILTER (WHERE status<>'ok' AND started_at > $1::timestamptz - interval '20 hours')::int tries, max(started_at) last FROM backups`, [now]))!;
  const age = r.good ? (+now - +r.good) / 36e5 : Infinity, night = now.getUTCHours() >= 1 && now.getUTCHours() < 5;
  if (age > 50 && r.good) await raise("backup-old", "There is no good backup from the last two days."); else if (r.good) await clear("backup-old", "There is a fresh backup again.");
  if (!s.saved && r.good) await raise("backup-key", "Save the recovery key of your backups. Without it nobody can open them if this server is lost.", 168);
  if (!(night ? age > 20 : age > 30) || r.tries >= 3 || (r.last && +now - +r.last < 55 * 60_000)) return null;
  return (await backUp()).status === "ok" ? "made" : "failed";
}
export async function backupView() {
  const s = await settings(), list = await q<Backup>(`SELECT * FROM backups ORDER BY started_at DESC LIMIT 14`);
  return { saved: s.saved, paused: Boolean(s.paused), away: s.away ? { endpoint: s.away.endpoint, bucket: s.away.bucket } : null, list };
}
export async function fileOf(id: string) { const b = await q1<{ file_name: string; bytes: string }>(`SELECT file_name, bytes FROM backups WHERE id=$1 AND here`, [id]); return b ? { name: b.file_name, bytes: Number(b.bytes), path: path.join(backupDir(), b.file_name) } : null; }
