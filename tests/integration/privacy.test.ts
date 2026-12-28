import fs from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "@/lib/env";
import { q, q1 } from "@/lib/db";
import { eraseContact, exportContact } from "@/domain/customers";
import { current, draftFor, draftTorch, outdated, publicNotice, publish, withdraw } from "@/domain/privacy";
import { cleanOne, preview, retentionTick, rulesOf, saveRules } from "@/domain/retention";
import { deleteWorkspace } from "@/domain/workspaces";
import { mediaPath } from "@/messaging/meta";
import { TOOLS } from "@/agents/tools";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string;
beforeAll(resetDb);
beforeEach(async () => { await q(`DELETE FROM workspaces`); await q(`DELETE FROM privacy_notices`); await q(`DELETE FROM users`); owner = await seedOwner(); ws = await seedWorkspace(owner); other = await seedWorkspace(owner, "Other Shop"); });
const RULES = { on: true, files: 12, chats: 24, people: 36 };
const ago = (months: number) => new Date(Date.now() - months * 30.5 * 864e5);
async function person(name: string, months: number, o: { ws?: string; phone?: string; email?: string } = {}) {
  const w = o.ws ?? ws, c = (await q1<{ id: string }>(`INSERT INTO contacts(workspace_id, name, phone, email, source, created_at, last_activity_at) VALUES ($1,$2,$3,$4,'owner',$5,$5) RETURNING id`, [w, name, o.phone ?? null, o.email ?? (o.phone ? null : `p${Math.random().toString(36).slice(2)}@x.test`), ago(months)]))!.id, t = (await q1<{ id: string }>(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, last_inbound_at) VALUES ($1,$2,'whatsapp',$3) RETURNING id`, [w, c, ago(months)]))!.id;
  const say = async (at: number, file = false) => { const m = (await q1<{ id: string }>(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated, at, media_kind, media_state, media_type) VALUES ($1,'in','hello','contact',false,$2,$3,$4,'image/png') RETURNING id`, [t, ago(at), file ? "image" : null, file ? "ready" : null]))!.id; if (file) { fs.mkdirSync(path.dirname(mediaPath(w, m)), { recursive: true }); fs.writeFileSync(mediaPath(w, m), "x"); } return m; };
  return { id: c, thread: t, say };
}
const invoice = (c: string, status: string, o: { kind?: string; test?: boolean } = {}) => q(`INSERT INTO invoices(workspace_id, kind, number, contact_id, test, status, currency, total, public_token, created_by) VALUES ($1,$2,$3,$4,$5,$6,'NGN',1000,$7,'x')`, [ws, o.kind ?? "invoice", `N-${Math.random()}`, c, o.test ?? false, status, Math.random().toString(36).repeat(3).slice(2, 30)]);
const started = () => q(`UPDATE privacy_settings SET starts_at=now() - interval '1 minute' WHERE workspace_id=$1`, [ws]);
const people = async (w = ws) => (await q<{ name: string }>(`SELECT name FROM contacts WHERE workspace_id=$1 ORDER BY name`, [w])).map((c) => c.name);

describe("clean-up", () => {
  it("is off until the owner switches it on, waits a week, and stops at once when switched off", async () => {
    const p = await person("Old Person", 60); await p.say(60, true); expect(await rulesOf(ws)).toMatchObject({ on: false, files: 12, chats: 24, people: 36 }); expect(await cleanOne(ws)).toEqual({ files: 0, chats: 0, people: 0 }); expect(await preview(ws, RULES)).toEqual({ files: 1, chats: 1, people: 1 });
    const r = await saveRules(ws, owner, RULES); expect(+r.startsAt! - Date.now()).toBeGreaterThan(6.9 * 864e5); await retentionTick(); expect(await people()).toEqual(["Old Person"]);
    await started(); await saveRules(ws, owner, { ...RULES, chats: 36 }); expect(+(await rulesOf(ws)).startsAt!).toBeLessThan(Date.now()); // later is no reason to wait again
    await saveRules(ws, owner, { ...RULES, chats: 12 }); expect(+(await rulesOf(ws)).startsAt!).toBeGreaterThan(Date.now()); await started(); await saveRules(ws, owner, { ...RULES, on: false }); await retentionTick(); expect(await people()).toEqual(["Old Person"]);
    await expect(saveRules(ws, owner, { ...RULES, files: 36, chats: 12 })).rejects.toThrow(/longer than the chat/); await expect(saveRules(ws, owner, { on: true, files: null, chats: null, people: null })).rejects.toThrow(/at least one/); await expect(saveRules(ws, owner, { ...RULES, people: 1 })).rejects.toThrow();
  });
  it("removes old files, then old messages, then people who never bought, and keeps every sale", async () => {
    const a = await person("Active Buyer", 5), f = await a.say(13, true), old = await a.say(30, true), fresh = await a.say(2, true); await invoice(a.id, "paid");
    const b = await person("Old Buyer", 60); await invoice(b.id, "paid"); await person("Asked Once", 40); const g = await person("Got A Quote", 40); await invoice(g.id, "sent", { kind: "quote" }); await q(`UPDATE invoices SET updated_at=$1 WHERE contact_id=$2`, [ago(40), g.id]); await person("Theirs", 60, { ws: other });
    await q(`INSERT INTO outbound_messages(workspace_id, provider, channel, contact_id, purpose, address, body, status, simulated, token, queued_at) VALUES ($1,'mock','whatsapp',$2,'service','+2348035550001','our old answer','sent',false,'tok-a',$3)`, [ws, a.id, ago(30)]);
    await saveRules(ws, owner, RULES); await started(); expect(await preview(ws, RULES)).toEqual({ files: 2, chats: 1, people: 2 }); expect(await retentionTick()).toBe(5);
    expect(await people()).toEqual(["Active Buyer", "Old Buyer"]); expect(await people(other)).toEqual(["Theirs"]); expect([f, old, fresh].map((m) => fs.existsSync(mediaPath(ws, m)))).toEqual([false, false, true]);
    expect(await q(`SELECT media_state s FROM inbox_messages WHERE thread_id=$1 ORDER BY at`, [a.thread])).toEqual([{ s: "cleaned" }, { s: "ready" }]); expect(await q(`SELECT body, status FROM outbound_messages`)).toEqual([{ body: "", status: "sent" }]);
    expect((await q(`SELECT 1 FROM invoices WHERE workspace_id=$1`, [ws]))).toHaveLength(3); expect((await rulesOf(ws)).removed).toEqual({ files: 2, chats: 1, people: 2 }); expect((await q(`SELECT 1 FROM notifications WHERE kind='privacy'`))).toHaveLength(1);
  });
  it("never touches someone with something open", async () => {
    const mk = async (n: string) => { const p = await person(n, 60); await p.say(60); return p; };
    await invoice((await mk("Owes Money")).id, "part_paid"); await q(`INSERT INTO deals(workspace_id, contact_id, title, stage, created_by) VALUES ($1,$2,'x','proposal','x')`, [ws, (await mk("Has Deal")).id]); await q(`INSERT INTO open_orders(workspace_id, number, contact_id, status, currency, subtotal, created_by) VALUES ($1,'O-1',$2,'confirmed','NGN',1,$3)`, [ws, (await mk("Has Order")).id, owner]);
    await q(`UPDATE inbox_threads SET waiting_since=now() WHERE id=$1`, [(await mk("Is Waiting")).thread]); await mk("Nothing Open"); await saveRules(ws, owner, RULES); await started(); await cleanOne(ws); expect(await people()).toEqual(["Has Deal", "Has Order", "Is Waiting", "Owes Money"]); expect(await q(`SELECT 1 FROM inbox_messages`)).toHaveLength(4);
  });
  it("cannot be reached by an agent", () => { expect(Object.keys(TOOLS).filter((t) => /privacy|retention|clean|erase/.test(t))).toEqual([]); });
});

describe("one customer", () => {
  it("is erased from everything but the money, and nobody else is", async () => {
    const c = await person("Ngozi Eze-Bello", 1, { phone: "+2348035550011", email: "ngozi@mail.test" }); await c.say(1); await invoice(c.id, "paid"); await person("Ngozi Obi", 1, { phone: "+2348035550012" });
    const conv = (await q1<{ id: string }>(`INSERT INTO conversations(workspace_id, created_by, title, mode) VALUES ($1,$2,'About Ngozi Eze-Bello','auto') RETURNING id`, [ws, owner]))!.id;
    await q(`INSERT INTO messages(conversation_id, workspace_id, role, content, status, tool_events) VALUES ($1,$2,'user','Call ngozi  eze-bello on 0803 555 0011 or NGOZI@mail.test. Ngozi Obi is on 0803 555 0012','complete',$3)`, [conv, ws, JSON.stringify([{ phone: 2348035550011, list: ["+2348035550011", "+2348035550012"], n: 5 }])]);
    await q(`INSERT INTO agent_tool_calls(workspace_id, agent, tool, input, status, result) VALUES ($1,'crm','x',$2,'ok',$2)`, [ws, JSON.stringify({ who: "Ngozi Eze-Bello", ok: true })]); await q(`INSERT INTO notifications(workspace_id, severity, kind, message) VALUES ($1,'info','x','Ngozi Eze-Bello paid'),($1,'info','x','Ngozi Obi paid')`, [ws]); await q(`INSERT INTO notifications(workspace_id, severity, kind, message) VALUES ($1,'info','x','Ngozi Eze-Bello of another shop')`, [other]);
    await q(`INSERT INTO outbound_messages(workspace_id, provider, channel, contact_id, purpose, address, body, status, simulated, token) VALUES ($1,'mock','whatsapp',$2,'service','+2348035550011','Dear Ngozi Eze-Bello','sent',false,'tok-b')`, [ws, c.id]);
    const copy = JSON.stringify(await exportContact(ws, c.id)); for (const t of ["hello", "Dear Ngozi"]) expect(copy).toContain(t);
    await eraseContact(ws, "user:x", c.id);
    const tables = (await q<{ t: string }>(`SELECT table_name t FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name) WHERE table_schema='public' AND table_type='BASE TABLE' AND column_name='workspace_id'`)).map((x) => x.t), left: string[] = [];
    for (const t of tables) for (const r of await q<{ r: string }>(`SELECT x::text r FROM ${t} x WHERE workspace_id=$1`, [ws])) if (/eze-bello|803\D*555\D*0011|ngozi@/i.test(r.r)) left.push(`${t}: ${r.r.slice(0, 120)}`);
    expect(left).toEqual([]); const m = (await q1<{ content: string; tool_events: { phone: number; list: string[]; n: number }[] }>(`SELECT content, tool_events FROM messages`))!; expect(m.content).toContain("Ngozi Obi is on 0803 555 0012"); expect(m.tool_events[0]).toMatchObject({ phone: 0, list: ["[erased]", "+2348035550012"], n: 5 });
    expect((await q<{ message: string }>(`SELECT message FROM notifications ORDER BY message`)).map((n) => n.message)).toEqual(["Ngozi Eze-Bello of another shop", "Ngozi Obi paid", "[erased] paid"].sort()); expect(await q(`SELECT contact_id, status FROM invoices`)).toEqual([{ contact_id: null, status: "paid" }]);
  });
  it("keeps the name in other texts when a second customer has the same one", async () => {
    const a = await person("Ada Obi", 1, { phone: "+2348035550021" }); await person("ada obi", 1, { phone: "+2348035550022" }); await q(`INSERT INTO notifications(workspace_id, severity, kind, message) VALUES ($1,'info','x','Ada Obi on 08035550021')`, [ws]); await eraseContact(ws, "user:x", a.id); expect((await q1<{ message: string }>(`SELECT message FROM notifications`))!.message).toBe("Ada Obi on [erased]");
  });
  it("takes chat files with it when a whole business is deleted", async () => {
    const p = await person("Any One", 1), m = await p.say(1, true), o = await person("Not This", 1, { ws: other }), k = await o.say(1, true); await deleteWorkspace(owner, ws, "Money Mechanics"); expect(fs.existsSync(mediaPath(ws, m))).toBe(false); expect(fs.existsSync(mediaPath(other, k))).toBe(true); fs.rmSync(path.join(env().ASSET_ROOT, "inbox", other), { recursive: true, force: true });
  });
});

describe("privacy pages", () => {
  const notice = async (o: object = {}) => ({ contact: "0803 000 0000", body: await draftFor(ws, "0803 000 0000"), sure: true, ...o });
  it("are public only after a person read and published them, and can be taken down", async () => {
    expect(await publicNotice(ws)).toBeNull(); await expect(publish(ws, owner, { ...(await notice()), sure: false })).rejects.toThrow(/Confirm/); await expect(publish(ws, owner, { ...(await notice()), body: await draftFor(ws, "") })).rejects.toThrow(/brackets/);
    await publish(ws, owner, await notice()); expect(await publicNotice(ws)).toMatchObject({ name: "Money Mechanics", contact: "0803 000 0000" }); expect(await publicNotice(other)).toBeNull(); expect(await publicNotice("x")).toBeNull();
    await publish(ws, owner, await notice({ body: `${await draftFor(ws, "0803 000 0000")}\n# More\nSecond text` })); expect((await current(ws))!.body).toContain("Second text"); expect(await q(`SELECT 1 FROM privacy_notices`)).toHaveLength(2); await withdraw(ws, owner); expect(await publicNotice(ws)).toBeNull(); await expect(withdraw(ws, owner)).rejects.toThrow();
  });
  it("say when the text no longer fits what the business does", async () => {
    await publish(ws, owner, await notice()); expect(await outdated(ws)).toBe(false); await saveRules(ws, owner, RULES); expect(await outdated(ws)).toBe(true); await publish(ws, owner, await notice()); expect(await outdated(ws)).toBe(false);
  });
  it("need an adviser's name for the notice of Torch itself", async () => {
    const body = draftTorch({ company: "TorchCo", contact: "a@b.test", hosting: "Railway, United States" }), n = { contact: "a@b.test", body, sure: true }; await expect(publish(null, owner, n)).rejects.toThrow(/adviser/); await publish(null, owner, { ...n, readBy: "Barrister Example" }); expect((await current(null))!.read_by).toBe("Barrister Example"); expect(await current(ws)).toBeNull();
  });
});
