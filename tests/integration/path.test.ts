import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { executeTool } from "@/agents/guardian";
import { TOOLS } from "@/agents/tools";
import "@/agents/tools-ops";
import { q, q1 } from "@/lib/db";
import { recordOrder } from "@/domain/commerce";
import { upsertContact } from "@/domain/customers";
import { forgetTraces } from "@/domain/forget";
import { createDoc } from "@/payments/invoices";
import { recordManual } from "@/payments/payments";
import { sendDoc } from "@/payments/reminders";
import { askAgain, change, choose, ChooseInput, keepCurrent, readiness, returnTo, saveAnswers, seen, StepInput, todayOf, view, type Who } from "@/path/path";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let me: Who, owner: string;
const start = (o: Record<string, unknown> = {}) => choose(me, ChooseInput.parse({ route: "sample-design", audience: "Local clubs", problem: "Hard to read notices", ...o }));
const act = async (b: Record<string, unknown>, w = me) => change(w, StepInput.parse({ path: (await view(w)).path!.id, ...b })), states = async () => (await view(me)).path!.steps.map((s) => s.state);
beforeEach(async () => { await resetDb(); owner = await seedOwner(); me = { ws: await seedWorkspace(owner, "Ada", "Africa/Lagos"), user: owner, tz: "Africa/Lagos" }; });

it("T17: someone with no answers, money or account chooses, and finishes one real task", async () => {
  await saveAnswers(me, { niche: "unsure" }); expect((await view(me)).asking!.answers).toEqual({ niche: "unsure" }); await start(); await start(); // pressed twice: one direction
  expect(await q(`SELECT status FROM paths`)).toEqual([{ status: "active" }]); expect(await states()).toEqual(["complete", "active", ...Array(6).fill("planned")]);
  const t = (await view(me)).path!.today!; expect(t).toMatchObject({ n: 2, late: false, early: false }); await expect(act({ op: "done", n: 2 })).rejects.toMatchObject({ code: "EVIDENCE_NEEDED" }); await expect(act({ op: "done", n: 2, text: t.sheet })).rejects.toMatchObject({ code: "EVIDENCE_NEEDED" });
  await act({ op: "done", n: 2, text: "SATURDAY 4 PM, Red v Blue" }); await act({ op: "done", n: 2, text: "again" });
  const v = (await view(me)).path!; expect(v.steps[1]).toMatchObject({ state: "complete", proof: [{ by: "person", text: "SATURDAY 4 PM, Red v Blue" }] }); expect(v.today).toMatchObject({ n: 3, early: true });
});
it("T18: another direction keeps the earlier one, and a business that exists starts further on", async () => {
  await start(); await act({ op: "done", n: 2, text: "My sample" }); await askAgain(me); expect((await view(me)).asking!.canKeep).toBe(true); await keepCurrent(me); expect((await view(me)).asking).toBeNull();
  await askAgain(me); await choose(me, ChooseInput.parse({ route: "growth-block", audience: "My customers", problem: "They ask and go quiet", stage: "customers", answers: { niche: "business" } }));
  const v = await view(me); expect(v.path!.steps.map((s) => s.state)).toEqual(["complete", "skipped", "skipped", "skipped", "skipped", "skipped", "active", "planned"]); expect(v.before).toMatchObject([{ done: 2 }]);
  await returnTo(me, v.before[0]!.id); const b = await view(me); expect(b.path!.steps[1]!.proof[0]!.text).toBe("My sample"); expect(b.path!.today!.n).toBe(3); expect(b.before).toHaveLength(1);
});
it("T18: a missed day gives a smaller step, and being stuck another way in, without losing anything", async () => {
  await start(); await q(`UPDATE path_steps SET plan_on=plan_on - 3 WHERE state='active'`); expect((await view(me)).path!.today!.late).toBe(true);
  await act({ op: "move", n: 2, days: 3 }); expect((await view(me)).path!.today).toMatchObject({ late: false, early: true }); await act({ op: "stuck", n: 2, text: "No idea what to draw" }); expect((await view(me)).path!.steps[1]).toMatchObject({ state: "blocked", blocker: "No idea what to draw" });
  await act({ op: "pause" }); await q(`UPDATE path_steps SET plan_on=plan_on - 30 WHERE plan_on IS NOT NULL`); await act({ op: "resume" }); expect((await view(me)).path!.today!.late).toBe(false);
  await act({ op: "done", n: 2, text: "Done at last" }); await act({ op: "reopen", n: 2 }); await act({ op: "done", n: 2, text: "Better one" }); expect((await view(me)).path!.steps[1]!.proof.map((p) => p.text)).toEqual(["Done at last", "Better one"]);
  expect((await q<{ kind: string }>(`SELECT kind FROM path_events ORDER BY id`)).map((e) => e.kind)).toEqual(["chosen", "moved", "stuck", "paused", "resumed", "done", "reopened", "done"]);
});
it("keeps what the person says apart from what Torch's records show, and never counts practice", async () => {
  await start({ stage: "built" }); const since = new Date(Date.now() - 60_000), c = (await upsertContact(me.ws, "t", { phone: "+2348030000001", name: "Bola Ade" }, "owner")).contact.id;
  const { id } = await createDoc(me.ws, owner, { kind: "invoice", contactId: c, currency: "NGN", test: true, content: { items: [{ name: "Set", quantity: 1, unitPrice: 5000 }] } }); await sendDoc(me.ws, owner, id, false); await recordManual(me.ws, { id: owner, name: "Ada" }, { invoiceId: id, source: "cash", amount: 5000, paidAt: new Date().toISOString(), key: randomUUID() });
  expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM payments WHERE workspace_id=$1 AND status='confirmed'`, [me.ws]))!.n).toBe(1); // it was really paid, as practice
  expect(await seen(me.ws, since)).toEqual({}); await q(`UPDATE paths SET started_at=$1`, [since]);
  await recordOrder(me.ws, "t", { externalRef: "A1", status: "paid", total: 50, currency: "NGN", items: [], occurredAt: new Date().toISOString() }, "webhook"); await recordOrder(me.ws, "t", { externalRef: "A2", status: "refunded", total: 50, currency: "NGN", items: [], occurredAt: new Date().toISOString() }, "webhook");
  await act({ op: "done", n: 5, text: "Told ten people" }); await act({ op: "done", n: 6 }); const s = (await view(me)).path!.steps; expect(s[4]!.proof).toMatchObject([{ by: "person" }]); expect(s[5]!.proof).toMatchObject([{ by: "record", text: "1 paid order" }]); expect(s[6]!.seen).toBeNull();
});
it("T20: a launch day is only a plan, and says what is missing", async () => {
  await start(); const day = (n: number) => new Date(Date.parse(todayOf(me.tz)) + n * 86400_000).toISOString().slice(0, 10), before = await q1(`SELECT (SELECT count(*) FROM posts) p, (SELECT count(*) FROM outbound_messages) m, (SELECT count(*) FROM launches) l`);
  for (const n of [0, -1, 400]) await expect(act({ op: "launch", on: day(n) })).rejects.toMatchObject({ code: "BAD_DATE" }); await act({ op: "launch", on: day(1) }); expect((await view(me)).path!.launchOn).toBe(day(1));
  expect((await readiness(me)).filter((c) => !c.ok).map((c) => c.href)).toEqual(["/path", "/path", "/library", "/launches"]); expect(await q1(`SELECT (SELECT count(*) FROM posts) p, (SELECT count(*) FROM outbound_messages) m, (SELECT count(*) FROM launches) l`)).toEqual(before);
});
it("belongs to one person in one business, refuses an old tab, and forgets a customer who asks", async () => {
  await start(); const mine = (await view(me)).path!.id, colleague = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ('k@x.test','x','member') RETURNING id`))!.id, other: Who = { ...me, ws: await seedWorkspace(owner, "Other") };
  for (const w of [{ ...me, user: colleague }, other]) { expect(await view(w)).toEqual({ asking: null, path: null, before: [] }); await expect(change(w, { op: "done", path: mine, n: 2, text: "Not mine" })).rejects.toMatchObject({ status: 409 }); await expect(returnTo(w, mine)).rejects.toMatchObject({ status: 404 }); }
  await expect(act({ op: "done", path: "00000000-0000-4000-8000-000000000000", n: 2, text: "Old tab" })).rejects.toMatchObject({ code: "PATH_CHANGED" });
  await act({ op: "done", n: 2, text: "Bola Ade said yes, call 0803 000 0001" }); const c = (await upsertContact(me.ws, "t", { phone: "+2348030000001", name: "Bola Ade" }, "owner")).contact; await forgetTraces(me.ws, { id: c.id, name: "Bola Ade", email: null, phone: "+2348030000001" });
  expect(JSON.stringify(await view(me))).not.toMatch(/Bola|0803 000/); await q(`DELETE FROM workspaces WHERE id=$1`, [me.ws]).catch(() => null);
});
it("lets an agent read the direction and the next step of the person who asks, never change them", async () => {
  const ctx = { workspaceId: me.ws, tz: me.tz, userId: owner, agent: "commander" }; expect(await executeTool(ctx as never, "guided_path", {})).toMatchObject({ status: "ok", result: { data: { direction: null } } });
  await start(); expect(await executeTool(ctx as never, "guided_path", {})).toMatchObject({ status: "ok", result: { data: { direction: { audience: "Local clubs" }, next: { name: "Make a first sample" } } } }); expect(await executeTool({ ...ctx, userId: null } as never, "guided_path", {})).toMatchObject({ status: "ok", result: { data: { direction: null } } }); expect(TOOLS.guided_path!.permission).toBe("read");
});

it("looks back once a week, offers only what the records support, and changes nothing without a yes", async () => {
  await start(); expect((await view(me)).path!.review).toBeNull(); const old = () => q(`UPDATE paths SET started_at=now()-interval '8 days', reviewed_at=reviewed_at-interval '8 days' WHERE status='active'`), rev = async () => (await view(me)).path!.review, aged = () => q(`UPDATE path_events SET created_at=created_at-interval '8 days'`); await old(); await aged();
  expect((await rev())!.changes).toEqual([{ id: "pace:3", what: "One step every three days", why: "No step fitted into this week." }]); await expect(act({ op: "review", take: "pace:7" })).rejects.toMatchObject({ code: "PATH_CHANGED" }); await act({ op: "review", take: null }); expect(await rev()).toBeNull(); expect((await view(me)).path!.pace).toBe(1); // no is an answer too, and it is not asked again
  await old(); await aged(); await act({ op: "review", take: "pace:3" }); await act({ op: "review", take: "pace:3" }); expect((await view(me)).path!.pace).toBe(3); await act({ op: "done", n: 2, text: "My sample" }); const d = new Date(`${todayOf(me.tz)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 3); expect((await view(me)).path!.steps[2]!.planOn).toBe(d.toISOString().slice(0, 10));
  await act({ op: "skip", n: 3 }); await act({ op: "done", n: 4, text: "It works" }); await old(); expect((await rev())!.changes.map((c) => c.id)).toEqual(["open:3"]); await act({ op: "review", take: "open:3" }); expect((await view(me)).path!.today!.n).toBe(3); expect(await q(`SELECT detail FROM path_events WHERE kind='reviewed' ORDER BY id`)).toEqual([{ detail: "No change" }, { detail: "One step every three days" }, { detail: "Go back to “Check that people want it”" }]);
  await recordOrder(me.ws, "t", { externalRef: "R1", status: "paid", total: 5000, currency: "NGN", items: [{ name: "Poster", quantity: 1, unitPrice: 5000 }], occurredAt: new Date().toISOString() }, "webhook"); await old(); expect((await rev())!.changes[0]).toMatchObject({ id: "finish:6", why: "Torch has a record of it: 1 paid order." }); await act({ op: "review", take: "finish:6" }); expect((await view(me)).path!.steps[5]).toMatchObject({ state: "complete", proof: [{ by: "record", text: "1 paid order" }] });
  await old(); await act({ op: "pause" }); expect(await rev()).toBeNull();
});
