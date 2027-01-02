import fs from "node:fs";
import type { PoolClient } from "pg";
import { pool, q } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import type { ZipEntry } from "@/lib/zip-stream";
import { mediaPath } from "@/messaging/meta";
import { assetPath } from "@/media/storage";
import { cell } from "@/payments/records";

/**
 * Everything Torch holds for one business, for its owner, whatever the state of its plan.
 * Tables are found from the database itself, so a table added later is included without anyone remembering it.
 * Keys, passwords and secret links are never included: `isSecret` names them, and a test refuses an unclassified new one.
 */
export const isSecret = (column: string) => /ciphertext|password|secret|csrf|nonce|_hash$|^hash$|(^|_)token$|key_version$|^idempotency_key$|^request_key$|^pay_url$/.test(column);
/** Not the business's own information: sign-in plumbing, and the installation's settings for its own billing. */
const SKIP = new Set(["action_keys", "oauth_states", "oauth_account_choices", "billing_settings", "sessions", "password_links", /* one person's own alarm and private notes; they download them on that page */ "rise_routines", "rise_occurrences", "rise_entries", "rise_tasks", "rise_turns", /* which tiles somebody chose for themselves */ "glance_tiles", /* one person's own job search: never part of a business */ "careers", "career_items", "career_skills", "career_jobs", "career_events", "career_cvs", "career_drafts", "career_people", "career_practice", "career_shares", "career_tasks", "career_awards", "users", "schema_migrations"]);
const NAMES: Record<string, string> = { contacts: "customers", inbox_threads: "chats", inbox_messages: "chat-messages", outbound_messages: "messages-sent", open_orders: "orders", open_order_items: "order-items", commerce_orders: "sales", business_dna: "business-facts", workspaces: "business", assets: "files-list", product_variants: "product-options" };
const fileName = (t: string) => NAMES[t] ?? t.replace(/_/g, "-"), id = (s: string) => `"${s.replace(/"/g, '""')}"`;

type Table = { name: string; columns: string[]; where: string };
export async function exportTables(c?: PoolClient): Promise<Table[]> {
  const cols = await q<{ t: string; c: string }>(`SELECT table_name t, column_name c FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name) WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name, ordinal_position`, [], c);
  const fks = await q<{ child: string; parent: string; cc: string; pc: string }>(`SELECT ch.relname child, pa.relname parent, a.attname cc, b.attname pc FROM pg_constraint k JOIN pg_class ch ON ch.oid=k.conrelid JOIN pg_class pa ON pa.oid=k.confrelid JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1] JOIN pg_attribute b ON b.attrelid=k.confrelid AND b.attnum=k.confkey[1]
    WHERE k.contype='f' AND k.connamespace='public'::regnamespace AND cardinality(k.conkey)=1 ORDER BY 1,2,3`, [], c);
  const by = new Map<string, string[]>(); for (const x of cols) if (!SKIP.has(x.t)) by.set(x.t, [...(by.get(x.t) ?? []), x.c]);
  const where = new Map<string, string>([["workspaces", "id=$1"]]);
  for (const [t, list] of by) if (list.includes("workspace_id")) where.set(t, "workspace_id=$1");
  // Details that hang from a table of the business, such as the lines of an order.
  for (let grew = true; grew;) { grew = false; for (const f of fks) if (by.has(f.child) && !where.has(f.child) && where.has(f.parent)) { where.set(f.child, `${id(f.cc)} IN (SELECT ${id(f.pc)} FROM ${id(f.parent)} WHERE ${where.get(f.parent)})`); grew = true; } }
  return [...where].map(([name, w]) => ({ name, where: w, columns: by.get(name)!.filter((x) => !isSecret(x)) })).sort((a, b) => fileName(a.name).localeCompare(fileName(b.name)));
}
const text = (v: unknown) => (v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);

let running = 0;
/** A download keeps a database connection while it reads, so only two run at a time. Call before the answer starts. */
export function assertExportFree() { if (running >= 2) throw new AppError("BUSY", "Another download is being made. Try again in a few minutes.", 429); }
/** One consistent moment: everything is read from the same snapshot, even if the shop keeps selling meanwhile. */
export async function* exportEntries(workspaceId: string, userId: string): AsyncGenerator<ZipEntry> {
  const c = await pool().connect(); let failed: Error | undefined, held = true;
  const lost = (e: Error) => { failed = e; };
  const done = () => { if (held) { held = false; running--; c.off("error", lost); c.release(failed); } };
  running++; c.on("error", lost);
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await c.query("SET LOCAL idle_in_transaction_session_timeout='60s'"); // someone who stops reading does not keep the connection
    const ws = (await c.query<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [workspaceId])).rows[0]!, counts: string[] = [];
    async function* rows(t: Table, json: boolean) {
      await c.query(`DECLARE ex NO SCROLL CURSOR FOR SELECT ${t.columns.map(id).join(", ")} FROM ${id(t.name)} WHERE ${t.where}`, [workspaceId]);
      try {
        yield json ? "[" : `\uFEFF${t.columns.join(",")}\r\n`;
        for (let n = 0; ;) {
          const r = (await c.query<Record<string, unknown>>("FETCH 500 FROM ex")).rows; if (!r.length) break;
          yield r.map((x, k) => (json ? `${n + k ? ",\n" : "\n"}${JSON.stringify(x)}` : `${t.columns.map((k2) => cell(text(x[k2]))).join(",")}\r\n`)).join(""); n += r.length;
        }
        if (json) yield "\n]\n";
      } finally { await c.query("CLOSE ex").catch(() => undefined); }
    }
    for (const t of await exportTables(c)) {
      const n = Number((await c.query<{ n: string }>(`SELECT count(*) n FROM ${id(t.name)} WHERE ${t.where}`, [workspaceId])).rows[0]!.n);
      if (!n) continue;
      counts.push(`${fileName(t.name)}: ${n}`);
      yield { name: `tables/${fileName(t.name)}.csv`, data: rows(t, false) };
      yield { name: `for-computers/${t.name}.json`, data: rows(t, true) };
    }
    yield { name: "tables/team-emails.csv", data: [`\uFEFFemail,role\r\n`, ...(await c.query<{ email: string; role: string }>(`SELECT u.email, m.role FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1`, [workspaceId])).rows.map((x) => `${cell(x.email)},${x.role}\r\n`)] };
    const uploads = (await c.query<{ id: string; storage_key: string; mime: string }>(`SELECT id, storage_key, mime FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL ORDER BY created_at`, [workspaceId])).rows;
    const sent = (await c.query<{ id: string; media_type: string | null }>(`SELECT m.id, m.media_type FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id WHERE t.workspace_id=$1 AND m.media_state='ready' ORDER BY m.at`, [workspaceId])).rows;
    await c.query("COMMIT"); done(); // files can take long and need no database
    const missing: string[] = [];
    async function* file(p: string) { for await (const b of fs.createReadStream(p)) yield b as Buffer; }
    const there = (p: string) => fs.promises.access(p, fs.constants.R_OK).then(() => true, () => false), ext = (mime: string | null) => (mime ?? "").split(/[/;]/)[1]?.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin";
    for (const a of uploads) { const p = assetPath(a.storage_key); if (await there(p)) yield { name: `files/${a.id}.${ext(a.mime)}`, data: file(p) }; else missing.push(`files/${a.id}`); }
    for (const m of sent) { const p = mediaPath(workspaceId, m.id); if (await there(p)) yield { name: `chat-files/${m.id}.${ext(m.media_type)}`, data: file(p) }; else missing.push(`chat-files/${m.id}`); }
    // Last, so it can say what was really written.
    yield { name: "README.txt", data: [`Everything Torch Growth holds for ${ws.name}\nMade on ${new Date().toISOString()}\n\ntables/         opens in Excel or Google Sheets\nfor-computers/  the same information, exact, for moving to another system\nfiles/          your pictures and videos. files-list.csv gives their names.\nchat-files/     pictures and voice notes customers sent you\n\nAmounts in invoices, payments, orders and expenses are in the smallest unit: 4500000 is 45,000.00.\nA ' before a value in tables/ stops Excel from reading it as a formula.\nPasswords, keys and secret links are left out on purpose. So are each person's own alarm and private notes in TorchRise: they download those themselves on that page.\nThis file holds your customers' details. Keep it safe.\n\nRows\n${counts.join("\n")}\n${missing.length ? `\nThese files could not be found on the server:\n${missing.join("\n")}\n` : ""}`] };
    await audit({ workspaceId, actor: `user:${userId}`, action: "export.all", entityType: "workspace", entityId: workspaceId, metadata: { missing: missing.length } });
  } catch (e) { failed = e as Error; throw e; } finally { if (held) { await c.query("ROLLBACK").catch(() => undefined); done(); } }
}
