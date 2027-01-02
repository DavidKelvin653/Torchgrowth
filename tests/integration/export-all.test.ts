import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { zipStream, type ZipEntry } from "@/lib/zip-stream";
import { upsertContact } from "@/domain/customers";
import { assertExportFree, exportEntries, exportTables, isSecret } from "@/domain/export-all";
import { receiveInbound } from "@/messaging/inbox";
import { mediaPath } from "@/messaging/meta";
import { createDoc } from "@/payments/invoices";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string;
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion"); other = await seedWorkspace(owner, "Rival Shop"); });
const collect = async (e: AsyncIterable<ZipEntry>) => { const out: Buffer[] = []; for await (const b of zipStream(e)) out.push(b); return Buffer.concat(out); };
const unzip = (b: Buffer) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "tg-zip-")), f = path.join(d, "x.zip"); fs.writeFileSync(f, b); execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;z.extractall(sys.argv[2])", f, path.join(d, "o")]); return (n: string) => fs.readFileSync(path.join(d, "o", n)); };

describe("download everything", () => {
  it("holds this business's records, exact and readable, and nothing of another's", async () => {
    const c = await upsertContact(ws, "t", { name: '=HYPERLINK("x")', phone: "+2348030000001", email: "ada@x.test" }, "owner"); await upsertContact(other, "t", { name: "Rival customer", email: "rival@x.test" }, "owner");
    await createDoc(ws, "t", { kind: "invoice", contactId: c.contact.id, currency: "NGN", content: { items: [{ name: "Gown, \"long\"\nred", quantity: 2, unitPrice: 4_500_000 }] } });
    const t = await receiveInbound(ws, "whatsapp", "+2348030000001", "Hello 👋 ẹ kú àárọ̀", { simulated: true }); const m = (await q1<{ id: string }>(`UPDATE inbox_messages SET media_state='ready', media_kind='image', media_type='image/png' WHERE thread_id=$1 RETURNING id`, [t.threadId]))!.id;
    fs.mkdirSync(path.dirname(mediaPath(ws, m)), { recursive: true }); fs.writeFileSync(mediaPath(ws, m), Buffer.alloc(300_000, 7));
    const zip = await collect(exportEntries(ws, owner)), get = unzip(zip);
    const people = JSON.parse(get("for-computers/contacts.json").toString()) as { name: string }[]; expect(people).toHaveLength(1); expect(people[0]!.name).toBe('=HYPERLINK("x")'); expect(get("tables/customers.csv").toString()).toContain(`"'=HYPERLINK(""x"")"`);
    expect(JSON.parse(get("for-computers/invoice_versions.json").toString())[0].content.items[0].unitPrice).toBe(4_500_000); expect(get("tables/chat-messages.csv").toString()).toContain("Hello 👋 ẹ kú àárọ̀"); expect(get(`chat-files/${m}.png`)).toHaveLength(300_000);
    expect(get("README.txt").toString()).toContain("customers: 1"); expect(get("tables/team-emails.csv").toString()).toContain("owner");
    for (const f of ["tables/customers.csv", "tables/business.csv", "for-computers/audit_events.json"]) expect(get(f).toString(), f).not.toMatch(/rival/i);
  });
  it("covers every table of a business, and leaves out every kind of secret", async () => {
    const tables = await exportTables(), names = tables.map((t) => t.name), has = await q<{ t: string }>(`SELECT table_name t FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name) WHERE table_schema='public' AND table_type='BASE TABLE' AND column_name='workspace_id'`);
    // A table that is left out must be named here with a reason: sign-in plumbing, and the installation's own billing settings.
    expect(has.map((x) => x.t).filter((t) => !names.includes(t)).sort()).toEqual(["action_keys", "billing_settings", "glance_tiles", "oauth_account_choices", "oauth_states", /* one person's own alarm and private notes, which they download on /rise */ "rise_entries", "rise_occurrences", "rise_routines", "rise_tasks", "rise_turns"]);
    for (const t of ["invoice_versions", "inbox_messages", "open_order_items", "site_page_versions", "link_clicks", "support_ticket_events", "subscription_periods"]) expect(names, t).toContain(t); for (const t of ["sessions", "users", "signup_links"]) expect(names).not.toContain(t);
    // A new column whose name sounds like a secret must be left out, or shown to be harmless and added here.
    const fine = [/* which part of a campaign, like "a1:B" */ "ad_objects.key", "finder_hidden.key", "prepared_work.key", "workflow_runs.trigger_key", "agent_test_runs.passed", "custom_agents.pass_mark", "ai_limits.scope_key", "notifications.dedupe_key", "proposals.dedupe_key", "bot_findings.dedupe_key", "assets.storage_key", "seo_keywords.keyword", "seo_keyword_snapshots.keyword_id"];
    expect(tables.flatMap((t) => t.columns.filter((c) => /key|token(?!s)|secret|cipher|pass|cred|auth_|hash(?!tag)/.test(c)).map((c) => `${t.name}.${c}`)).filter((x) => !fine.includes(x) && !/token_limit|token_cap|token_version|_mtok|token_expires_at/.test(x)).sort()).toEqual([]);
    for (const c of ["secret_ciphertext", "public_token", "token", "token_hash", "webhook_verify_token", "pay_url"]) expect(isSecret(c), c).toBe(true); for (const c of ["reserved_tokens", "daily_token_limit", "name"]) expect(isSecret(c), c).toBe(false);
  });
  it("does not leak planted secrets", async () => {
    await q(`INSERT INTO payment_accounts(workspace_id, mode, secret_ciphertext, signing_ciphertext, created_by) VALUES ($1,'live','PLANTED-1','PLANTED-2',$2)`, [ws, owner]);
    await q(`INSERT INTO workspace_invites(workspace_id, email, role, token_hash, invited_by) VALUES ($1,'x@y.test','viewer','PLANTED-3',$2)`, [ws, owner]);
    const all: string[] = []; for await (const e of exportEntries(ws, owner)) for await (const p of e.data) all.push(String(p)); expect(all.join("")).not.toContain("PLANTED"); expect(all.join("")).toContain("x@y.test");
  });
  it("gives its database connection back when the download is stopped half-way", async () => {
    // More often than the pool has connections (10), so a single one that is kept would block the next.
    for (let i = 0; i < 12; i++) { const z = zipStream(exportEntries(ws, owner)); await z.next(); await z.return(undefined); }
    expect(await q1(`SELECT 1 one`)).toEqual({ one: 1 });
    const a = zipStream(exportEntries(ws, owner)), b = zipStream(exportEntries(ws, owner)); await a.next(); assertExportFree(); await b.next(); expect(() => assertExportFree()).toThrow(/Another download/); await a.return(undefined); await b.return(undefined); assertExportFree();
  });
  it("streams more than fits in one buffer without losing a byte", async () => {
    const part = Buffer.from("0123456789abcdef".repeat(4096)); const get = unzip(await collect((async function* () { yield { name: "big.bin", data: (function* () { for (let i = 0; i < 400; i++) yield part; })() }; yield { name: "empty.txt", data: [] }; })())); expect(get("big.bin")).toHaveLength(part.length * 400); expect(get("empty.txt")).toHaveLength(0);
  });
});
