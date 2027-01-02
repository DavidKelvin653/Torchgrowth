import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { q, q1, pool } from "@/lib/db";
import { env, resetEnvCache } from "@/lib/env";
import { newStorageKey, writeAsset } from "@/media/storage";
import { clear, openAlerts, raise } from "@/ops/alerts";
import { backUp, backupDir, backupTick, backupView, differs, fileOf, keyIsSaved, recoveryKey, setAway } from "@/ops/backup";
import { markFixed, newProblems, problems, remember } from "@/ops/errors";
import { publicStatus, sample, share, solveIncident, tellEveryone, watchWorker } from "@/ops/health";
import { addDevice, pushKeys } from "@/ops/push";
import { report, webMinute, workerNight, workerNow } from "@/ops/storage";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "torch-reliab-")), before = process.env.ASSET_ROOT;
let owner: string, ws: string, key: string;
const notices = async () => (await q<{ message: string }>(`SELECT message FROM notifications WHERE kind='system' ORDER BY created_at`)).map((n) => n.message);
const photo = async (text: string) => { const k = newStorageKey("jpg"); await writeAsset(k, Buffer.from(text)); await q(`INSERT INTO assets(workspace_id, kind, storage_key, sha256, mime, byte_size, validation_status) VALUES ($1,'image',$2,'x','image/jpeg',$3,'VALID')`, [ws, k, text.length]); return k; };
beforeAll(async () => { process.env.ASSET_ROOT = root; process.env.AGENT_CONNECT_ALLOW_LOCAL = "true"; resetEnvCache(); await resetDb(); });
beforeEach(async () => { await q(`TRUNCATE backups, app_errors, alerts, alert_devices, health_days, incidents, notifications, worker_heartbeats`); await q(`DELETE FROM system_settings WHERE key IN ('backup','health','storage','backup_wanted')`); await q(`DELETE FROM workspaces`); await q(`DELETE FROM users`); fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(root); owner = await seedOwner(); ws = await seedWorkspace(owner); key = await recoveryKey(owner); });
afterAll(async () => { process.env.ASSET_ROOT = before; delete process.env.AGENT_CONNECT_ALLOW_LOCAL; resetEnvCache(); fs.rmSync(root, { recursive: true, force: true }); });

describe("backups", () => {
  it("removes a test copy that could not be removed earlier, and never another database", async () => {
    const name = "torch_backup_check_00000000000000aa"; await pool().query(`DROP DATABASE IF EXISTS ${name}`); await pool().query(`CREATE DATABASE ${name}`); await q(`INSERT INTO backups(status, finished_at, scratch_db) VALUES ('ok', now(), $1), ('failed', now(), 'postgres')`, [name]);
    await backUp({ rehearse: false }); expect(await q(`SELECT datname FROM pg_database WHERE datname IN ($1, 'postgres')`, [name])).toEqual([{ datname: "postgres" }]); expect(await q(`SELECT 1 FROM backups WHERE scratch_db IS NOT NULL`)).toEqual([]);
  });
  it("hold every record and file, are tested, and open without Torch by the documented script", async () => {
    const a = await photo("first photo"), b = await photo("second, ₦5,000"); fs.mkdirSync(path.join(root, "inbox/x"), { recursive: true }); fs.writeFileSync(path.join(root, "inbox/x/voice"), "chat file");
    await q(`UPDATE system_settings SET value='{"stopped": false}' WHERE key='global_stop'`);
    const r = await backUp(); expect(r).toMatchObject({ status: "ok", restored: true, restore_note: null, file_count: 3, lost_files: 0, here: true, away: false, problem: null });
    const f = (await fileOf(r.id))!; expect(fs.statSync(f.path).size).toBe(f.bytes); expect(fs.statSync(f.path).mode & 0o077).toBe(0);
    expect(fs.readFileSync(f.path).includes("second, ₦5,000")).toBe(false); expect(fs.readdirSync(backupDir())).toEqual([f.name]);
    expect((await q(`SELECT 1 FROM pg_database WHERE datname=$1`, [`torch_backup_check_${r.id.replace(/-/g, "").slice(0, 16)}`]))).toEqual([]);
    // The way a person does it on a new server, with only the file and the key.
    const name = `${new URL(env().DATABASE_URL).pathname.slice(1)}_back`, url = new URL(env().DATABASE_URL); url.pathname = `/${name}`; const into = path.join(os.tmpdir(), `${name}-${process.pid}`);
    await pool().query(`DROP DATABASE IF EXISTS ${name}`); await pool().query(`CREATE DATABASE ${name}`);
    const restore = (pass: string) => execFileSync("bash", ["scripts/restore.sh", f.path], { env: { ...process.env, DATABASE_URL: url.toString(), ASSET_ROOT: into, BACKUP_PASSPHRASE: pass }, stdio: "pipe" }).toString();
    try {
      expect(() => restore("WRONG-KEY")).toThrow(); expect(restore(key)).toContain("Publishing is STOPPED"); expect(() => restore(key)).toThrow(/non-empty/);
      const c = new pg.Client({ connectionString: url.toString() }); await c.connect();
      try {
        expect((await c.query(`SELECT name FROM workspaces`)).rows).toEqual([{ name: "Money Mechanics" }]); expect((await c.query(`SELECT count(*)::int n FROM assets`)).rows[0].n).toBe(2);
        expect((await c.query(`SELECT value->>'stopped' s FROM system_settings WHERE key='global_stop'`)).rows[0].s).toBe("true"); expect((await c.query(`SELECT value->>'paused' s FROM system_settings WHERE key='backup'`)).rows[0].s).toBe("true"); expect((await c.query(`SELECT status FROM backups`)).rows).toEqual([{ status: "failed" }]);
      } finally { await c.end(); }
      expect(fs.readFileSync(path.join(into, a), "utf8")).toBe("first photo"); expect(fs.readFileSync(path.join(into, b), "utf8")).toBe("second, ₦5,000"); expect(fs.readFileSync(path.join(into, "inbox/x/voice"), "utf8")).toBe("chat file"); expect(fs.existsSync(path.join(into, ".backups"))).toBe(false);
    } finally { await pool().query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); fs.rmSync(into, { recursive: true, force: true }); }
  }, 90_000);
  it("say so when a file is missing, and see any difference between two copies", async () => {
    const a = await photo("gone soon"); fs.rmSync(path.join(root, a)); expect(await backUp()).toMatchObject({ status: "ok", lost_files: 1 }); expect(await notices()).toEqual(["1 file is missing on the server, so the backup does not have it."]);
    expect(differs({ a: ["1", "5"], b: ["2", "1"] }, { a: ["1", "6"], c: ["0", "0"] })).toEqual(["a", "b", "c"]);
  }, 60_000);
  it("fail honestly: nothing half finished stays, one alert, and the server details stay out of the notice", async () => {
    const path0 = process.env.PATH; process.env.PATH = "/nonexistent"; let r; try { r = await backUp(); } finally { process.env.PATH = path0; }
    expect(r).toMatchObject({ status: "failed", here: false }); expect(r.problem).toBeTruthy(); expect(fs.readdirSync(backupDir())).toEqual([]); expect(await notices()).toEqual(["The backup failed. Open Settings, Backups and alerts."]);
    await q(`UPDATE system_settings SET value=value||'{"cipher":"v1.a.b.c"}' WHERE key='backup'`); expect((await backUp()).problem).toContain("TOKEN_ENCRYPTION_KEY"); await q(`DELETE FROM system_settings WHERE key='backup'`);
    await backUp(); expect((await notices()).at(-1)).toBe("The backup works again."); expect(await openAlerts()).toEqual([]);
  }, 60_000);
  it("happen once a night by themselves, try again after a failure, and stop in a restored copy", async () => {
    const night = new Date(); night.setUTCHours(2, 0, 0, 0); const at = (h: number) => new Date(+night + h * 36e5), add = (status: string, d: Date) => q(`INSERT INTO backups(status, started_at) VALUES ($1,$2)`, [status, d]);
    await add("ok", at(-10)); expect(await backupTick(night)).toBeNull(); await q(`TRUNCATE backups`); await add("ok", at(-24)); await add("failed", at(-0.5)); expect(await backupTick(night)).toBeNull();
    await q(`TRUNCATE backups`); for (const h of [-3, -2, -1.5]) await add("failed", at(h)); expect(await backupTick(night)).toBeNull();
    await q(`TRUNCATE backups`); await q(`UPDATE system_settings SET value=value||'{"paused":true}' WHERE key='backup'`); expect(await backupTick(night)).toBeNull(); await q(`UPDATE system_settings SET value=value||'{"paused":false}' WHERE key='backup'`);
    await add("running", new Date(Date.now() - 60_000)); expect(await backupTick(night)).toBeNull(); await expect(backUp()).rejects.toThrow("already being made"); await q(`UPDATE backups SET started_at=now() - interval '3 hours'`);
    await q(`UPDATE backups SET started_at=now() - interval '30 hours'`); expect(await backupTick(new Date(+at(24)))).toBe("made"); expect((await q(`SELECT problem FROM backups WHERE status='failed'`))).toEqual([{ problem: "Torch was restarted during the backup" }]);
    await backupTick(new Date()); expect(await notices()).toEqual(["Save the recovery key of your backups. Without it nobody can open them if this server is lost."]); await keyIsSaved(owner); expect((await backupView()).saved).toBe(true);
    expect(await recoveryKey(owner)).toBe(key); // saving a setting never makes a new key
  }, 60_000);
  it("are made by the website when it does not share its files with the worker, and the owner hears why", async () => {
    await photo("only here"); expect(await report("web")).toBe(false); expect(await webMinute(true)).toBeNull(); expect(await q(`SELECT 1 FROM backups`)).toEqual([]);
    expect(await report("worker", "another-disk")).toBe(true); expect(await notices()).toEqual([expect.stringContaining("do not share their files")]);
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "torch-other-")); process.env.ASSET_ROOT = other; resetEnvCache(); try { expect(await workerNight()).toBeNull(); await workerNow(); } finally { process.env.ASSET_ROOT = root; resetEnvCache(); fs.rmSync(other, { recursive: true, force: true }); }
    expect(await q(`SELECT 1 FROM backups`)).toEqual([]); expect(await webMinute(false)).toBe("ok"); expect(await webMinute(false)).toBeNull(); expect(await q(`SELECT file_count, lost_files FROM backups`)).toEqual([{ file_count: 1, lost_files: 0 }]);
    expect(await Promise.allSettled([backUp(), backUp()]).then((r) => r.filter((x) => x.status === "rejected").length)).toBe(1); // never two at the same time
    await workerNow(); expect((await notices()).at(-1)).toBe("The website and the worker share their files again.");
  }, 60_000);
  it("go to outside storage, count only when it kept them whole, and only our own old ones are removed", async () => {
    const kept = new Map<string, Buffer>(); let lose = false;
    const s = http.createServer((req, res) => { const parts: Buffer[] = []; req.on("data", (c) => parts.push(c)); req.on("end", () => { if (!/^AWS4-HMAC-SHA256 Credential=key-id-1\//.test(req.headers.authorization ?? "")) return res.writeHead(403).end(); const k = req.url!; if (req.method === "PUT") { const b = Buffer.concat(parts); kept.set(k, lose ? b.subarray(0, 10) : b); return res.writeHead(200).end(); } if (req.method === "DELETE") { kept.delete(k); return res.writeHead(204).end(); } const b = kept.get(k); return b ? res.writeHead(200, { "content-length": b.length }).end() : res.writeHead(404).end(); }); });
    await new Promise<void>((d) => s.listen(0, "127.0.0.1", d)); const endpoint = `http://127.0.0.1:${(s.address() as AddressInfo).port}`, store = { endpoint, region: "auto", bucket: "my-backups", keyId: "key-id-1", secret: "very-secret-value" };
    try {
      await expect(setAway(owner, { ...store, keyId: "wrong-key" })).rejects.toThrow("The storage refused the key. Nothing was saved."); await setAway(owner, store); expect(kept.size).toBe(0);
      expect(JSON.stringify([await q(`SELECT value FROM system_settings`), await backupView()])).not.toContain("very-secret-value");
      const r = await backUp(); expect(r.away).toBe(true); expect(kept.get(`/my-backups/${r.file_name}`)!.equals(fs.readFileSync((await fileOf(r.id))!.path))).toBe(true);
      lose = true; const bad = await backUp(); expect(bad).toMatchObject({ status: "ok", away: false, away_note: "The storage did not keep the whole file", here: true }); lose = false;
      kept.set("/my-backups/their-own-file", Buffer.from("x")); await q(`INSERT INTO backups(status, started_at, file_name, away) SELECT 'ok', now() - make_interval(days => g), 'torch-backup-old-' || g, true FROM generate_series(1,16) g`); for (let g = 1; g <= 16; g++) kept.set(`/my-backups/torch-backup-old-${g}`, Buffer.from("x"));
      await backUp(); expect(kept.has("/my-backups/their-own-file")).toBe(true); expect(kept.has("/my-backups/torch-backup-old-16")).toBe(false); expect([...kept.keys()].filter((k) => k.includes("torch-backup") && k !== `/my-backups/${bad.file_name}`)).toHaveLength(14);
      expect((await q(`SELECT 1 FROM backups WHERE here`))).toHaveLength(2);
    } finally { s.close(); }
  }, 90_000);
});

describe("alerts and problems", () => {
  it("tell once, tell when it is over, and tell again if it comes back", async () => {
    expect(await Promise.all([raise("x", "Bad"), raise("x", "Bad")])).toContain(false); expect(await raise("x", "Bad")).toBe(false); await q(`UPDATE alerts SET told_at=now() - interval '25 hours'`); expect(await raise("x", "Bad")).toBe(true);
    expect(await clear("x", "Good")).toBe(true); expect(await clear("x", "Good")).toBe(false); expect(await raise("x", "Bad")).toBe(true); expect(await notices()).toEqual(["Bad", "Bad", "Good", "Bad"]);
  });
  it("count the same problem once, without private details, and jobs that try again only later", async () => {
    for (const n of ["Ada", "Bola"]) await remember("page /i/[token]", new Error(`Cannot read "${n}" of +234 803 555 0011`)); await remember("job send_mail", "timeout"); await remember(`GET /api/x/${"ab12".repeat(12)}?token=1`, "x");
    const l = await problems(); expect(l).toHaveLength(3); expect(l.find((p) => p.place.startsWith("page"))!.seen).toBe(2); expect(JSON.stringify(l)).not.toMatch(/Ada|Bola|803|ab12|token=1/);
    expect((await newProblems()).map((p) => p.place).sort()).toEqual(["GET /api/x/[id]", "page /i/[token]"]); expect(await newProblems()).toEqual([]); await remember("job send_mail", "timeout"); await remember("job send_mail", "timeout"); expect((await newProblems()).map((p) => p.place)).toEqual(["job send_mail"]);
    const id = l.find((p) => p.place.startsWith("page"))!.id; await markFixed(id); expect((await problems()).some((p) => p.id === id)).toBe(false); await remember("page /i/[token]", new Error(`Cannot read "Chi" of +234 803 555 0011`)); expect((await newProblems()).map((p) => p.id)).toEqual([id]);
  });
  it("report a quiet worker from the website, and nothing on a new installation", async () => {
    await watchWorker(); expect(await notices()).toEqual([]); await q(`INSERT INTO worker_heartbeats(worker_id, started_at, last_seen_at, version, health) VALUES ('w', now(), now() - interval '6 minutes', '1', '{}')`);
    await watchWorker(); await watchWorker(); expect(await notices()).toHaveLength(1); expect((await publicStatus()).now.work).toBe(false); await q(`UPDATE worker_heartbeats SET last_seen_at=now()`); await watchWorker(); expect(await notices()).toHaveLength(2);
  });
  it("keep one pair of keys, encrypted, and refuse an address that is no phone", async () => {
    const [a, b] = await Promise.all([pushKeys(), pushKeys()]); expect(a).toEqual(b); expect(JSON.stringify(await q(`SELECT value FROM system_settings WHERE key='push_keys'`))).not.toContain(a.private);
    await expect(addDevice(owner, { endpoint: "https://internal.test/x", p256dh: a.public, auth: Buffer.alloc(16).toString("base64url") })).rejects.toThrow(); await addDevice(owner, { endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: a.public, auth: Buffer.alloc(16).toString("base64url") }); expect(await q1(`SELECT count(*)::int n FROM alert_devices`)).toEqual({ n: 1 });
  });
});

describe("status page", () => {
  const good = { app: async () => true, work: async () => true, files: async () => true };
  it("reports a part after two bad checks, and shows only what was measured", async () => {
    await q(`INSERT INTO worker_heartbeats(worker_id, started_at, last_seen_at, version, health) VALUES ('w', now(), now(), '1', '{}')`); expect(await publicStatus()).toMatchObject({ now: { app: true, work: true, files: null }, since: null });
    await sample({ ...good, files: async () => false }); expect(await notices()).toEqual([]); await sample({ ...good, files: async () => { throw new Error("x"); } }); expect(await notices()).toHaveLength(1); expect((await publicStatus()).now.files).toBe(false);
    await sample(good); expect((await notices()).at(-1)).toBe("Works again: photos and files."); const s = await publicStatus(); expect(s.now).toEqual({ app: true, work: true, files: true }); expect(s.days.files).toEqual([expect.objectContaining({ ok: 1, bad: 2, missing: 0 })]); expect(share(s.days.app)).toBe(100);
  });
  it("counts hours when nobody checked, holds no names, and shows the owner's notices", async () => {
    await q(`INSERT INTO health_days(day, part, ok, bad) SELECT (now() AT TIME ZONE 'UTC')::date - g, p, CASE g WHEN 2 THEN 100 WHEN 1 THEN 188 END, 0 FROM generate_series(1,2) g, unnest(ARRAY['app','work','files']) p`); const s = await publicStatus(); expect(s.days.app[1]).toMatchObject({ ok: 188, missing: 100 }); expect(share(s.days.app)!).toBeLessThan(75);
    await expect(tellEveryone(owner, "no")).rejects.toThrow(); const i = await tellEveryone(owner, "Payments are slow today"); expect((await publicStatus()).incidents[0]).toMatchObject({ message: "Payments are slow today", solved_at: null }); await solveIncident(owner, i.id, "The bank fixed it"); await expect(solveIncident(owner, i.id, "")).rejects.toThrow();
    const all = JSON.stringify(await publicStatus()); expect(all).toContain("The bank fixed it"); expect(all).not.toMatch(/Money Mechanics|example\.test/); expect(all).not.toContain(owner);
  });
});
