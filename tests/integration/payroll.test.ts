import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { payPeriod } from "@/lib/payroll";
import { needed } from "@/lib/roles";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { dispatchQueue } from "@/messaging/core";
import { addItem, approvePay, cancelSlip, drafts, giveAdvance, keptBack, listAdvances, listSlips, listStaff, payrollTick, recordPay, savePayday, saveStaff, staffOf, stopItem, voidAdvance, voidPay } from "@/payments/payroll";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let ws: string, owner: string;
const W = () => ({ id: ws, name: "Good Homes" }), today = () => new Date().toISOString().slice(0, 10), month = () => payPeriod(today(), "month");
const hire = async (name = "Musa Bala", o: object = {}) => (await saveStaff(ws, owner, { name, salary: 10_000_000, currency: "NGN", every: "month", startsOn: month().from, ...o })).id;
const item = (o: object) => addItem(ws, owner, { staffId: null, name: "Pension", kind: "deduct", ...o });
const seen = async (staffId?: string) => (await drafts(ws)).filter((d) => !staffId || d.staff_id === staffId).map((d) => ({ staffId: d.staff_id, from: d.from, seen: d.seen }));
const approve = async (staffId?: string) => approvePay(ws, owner, { decision: "approve", items: await seen(staffId) });
const unpaid = async () => (await listSlips(ws)).filter((s) => !s.payment_id && !s.skipped);
const pay = async (o: object = {}) => { const l = await unpaid(); return recordPay(W(), owner, { id: randomUUID(), slips: l.map((s) => s.id), currency: "NGN", amount: l.reduce((n, s) => n + Number(s.net), 0), paidOn: today(), method: "transfer", ...o }); };
const advance = (staffId: string, amount: number, back: number, id = randomUUID()) => giveAdvance(ws, owner, { id, staffId, amount, back, givenOn: today() });
const spent = () => q(`SELECT amount, category, note FROM expenses WHERE workspace_id=$1 AND removed_at IS NULL ORDER BY amount::bigint`, [ws]);
/** As if Torch had known the person for some months. */
const since = (id: string, months: number) => q(`UPDATE staff SET starts_on=(date_trunc('month', now()) - make_interval(months => $2))::date, created_at=date_trunc('month', now()) - make_interval(months => $2) WHERE id=$1`, [id, months]);
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes", "UTC"); });

describe("preparing pay", () => {
  it("is done by itself, with allowances and deductions for everyone or one person", async () => {
    const a = await hire(), b = await hire("Joy", { salary: 5_000_000 }); await item({ rateBp: 800, passOn: true }); await item({ staffId: a, name: "Transport", kind: "add", amount: 1_000_000, currency: "NGN" }); const late = await item({ staffId: b, name: "Late", amount: 200_000, currency: "NGN", onlyOn: month().from }); await item({ staffId: b, name: "Old", amount: 1, currency: "NGN", onlyOn: "2020-01-01" });
    expect((await drafts(ws)).map((d) => [d.name, d.gross, d.net])).toEqual([["Musa Bala", 11_000_000, 10_200_000], ["Joy", 5_000_000, 4_400_000]]); await stopItem(ws, owner, late.id); expect((await drafts(ws))[1]!.net).toBe(4_600_000); await approve(); expect(await keptBack(ws)).toEqual([{ month: month().from.slice(0, 7), name: "Pension", currency: "NGN", amount: "1200000" }]); expect(await drafts(ws)).toEqual([]);
    for (const bad of [{ amount: 1, currency: "NGN", rateBp: 1 }, {}, { kind: "add", rateBp: 1, passOn: true }, { rateBp: 1, onlyOn: month().from }]) await expect(item(bad)).rejects.toMatchObject({ status: 422 });
  });
  it("keeps every month that nobody decided, but asks nothing from before the person was added or after they left", async () => {
    const a = await hire("Musa", { startsOn: "2020-01-01" }); expect(await drafts(ws)).toHaveLength(1); await since(a, 2); expect((await drafts(ws)).map((d) => d.from)).toHaveLength(3); const s = (await listStaff(ws))[0]!;
    await saveStaff(ws, owner, { id: a, name: "Musa", salary: 10_000_000, currency: "NGN", every: "month", startsOn: s.starts_on, endsOn: payPeriod(s.starts_on, "month").to }); expect((await drafts(ws)).map((d) => d.from)).toEqual([s.starts_on]);
    await hire("Weekly", { every: "week", salary: 700, startsOn: payPeriod(today(), "week").from }); expect((await drafts(ws)).find((d) => d.name === "Weekly")).toMatchObject({ net: 700, ...payPeriod(today(), "week") });
  });
});

describe("advances", () => {
  it("are an expense once and come off each pay until they are paid back, across several waiting months", async () => {
    const a = await hire(); await since(a, 2); const id = randomUUID(); expect((await Promise.all([advance(a, 5_000_000, 2_000_000, id), advance(a, 5_000_000, 2_000_000, id)])).map((x) => x.created).sort()).toEqual([false, true]); expect(await spent()).toEqual([{ amount: "5000000", category: "Salary advance", note: null }]);
    expect((await drafts(ws)).map((d) => d.net)).toEqual([8_000_000, 8_000_000, 9_000_000]); await approve(); expect((await listAdvances(ws))[0]!.left).toBe("0"); await expect(voidAdvance(ws, owner, id)).rejects.toMatchObject({ code: "USED" });
    const slip = (await unpaid())[0]!; await cancelSlip(ws, owner, slip.id); expect((await listAdvances(ws))[0]!.left).toBe("1000000"); expect((await drafts(ws)).map((d) => d.net)).toEqual([9_000_000]);
  });
  it("can be taken out when nothing was paid back", async () => { const a = await hire(), id = randomUUID(); await advance(a, 100, 100, id); await voidAdvance(ws, owner, id); expect([await spent(), (await drafts(ws))[0]!.net]).toEqual([[], 10_000_000]); await expect(advance(a, 1, 1).then(() => giveAdvance(ws, owner, { id: randomUUID(), staffId: a, amount: 1, back: 1, givenOn: "2999-01-01" }))).rejects.toMatchObject({ code: "FUTURE" }); });
});

describe("approving", () => {
  it("counts for exactly the pay that was seen, once, and never changes afterwards", async () => {
    const a = await hire(), was = await seen(); await item({ staffId: a, rateBp: 1000 }); await expect(approvePay(ws, owner, { decision: "approve", items: was })).rejects.toMatchObject({ code: "CHANGED" }); const now = await seen();
    expect((await Promise.allSettled([1, 2].map(() => approvePay(ws, owner, { decision: "approve", items: now })))).map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]); await saveStaff(ws, owner, { id: a, name: "Musa", salary: 1, currency: "NGN", every: "month", startsOn: month().from }); expect((await listSlips(ws)).map((s) => s.net)).toEqual(["9000000"]);
    for (const set of ["net=1", "gross=1", "lines='[]'", "skipped=true"]) await expect(q(`UPDATE payslips SET ${set}`)).rejects.toThrow(); await expect(saveStaff(ws, owner, { id: a, name: "Musa", salary: 1, currency: "USD", every: "month", startsOn: month().from })).rejects.toMatchObject({ code: "STARTED" });
  });
  it("refuses deductions above the pay, all or nothing, and can skip a pay", async () => {
    const a = await hire(), b = await hire("Joy"); await item({ staffId: a, amount: 10_000_001, currency: "NGN" }); await expect(approve()).rejects.toMatchObject({ code: "TOO_MUCH" }); expect(await listSlips(ws)).toEqual([]);
    await approvePay(ws, owner, { decision: "skip", items: await seen(a) }); await approve(b); expect(await drafts(ws)).toEqual([]); const none = (await listSlips(ws)).find((s) => s.skipped)!; await expect(recordPay(W(), owner, { id: randomUUID(), slips: [none.id], currency: "NGN", amount: 1, paidOn: today(), method: "cash" })).rejects.toMatchObject({ code: "CHANGED" }); await cancelSlip(ws, owner, none.id); expect(await drafts(ws)).toHaveLength(1);
  });
});

describe("paying", () => {
  it("is written down once, as one expense without names, and can be taken out", async () => {
    await hire(); await hire("Joy", { salary: 5_000_000 }); await approve(); await expect(pay({ amount: 1 })).rejects.toMatchObject({ code: "CHANGED" }); await expect(pay({ paidOn: "2999-01-01" })).rejects.toMatchObject({ code: "FUTURE" });
    const id = randomUUID(); expect((await Promise.all([pay({ id }), pay({ id })].map((p) => p.catch(() => ({ created: false }))))).filter((r) => r.created)).toHaveLength(1); expect(await spent()).toEqual([{ amount: "15000000", category: "Salaries", note: null }]); expect(await unpaid()).toEqual([]);
    const s = (await listSlips(ws))[0]!; await expect(cancelSlip(ws, owner, s.id)).rejects.toMatchObject({ code: "PAID" }); await expect(recordPay(W(), owner, { id: randomUUID(), slips: [s.id], currency: "NGN", amount: Number(s.net), paidOn: today(), method: "cash" })).rejects.toMatchObject({ code: "CHANGED" });
    await voidPay(ws, owner, id); expect([await spent(), (await unpaid()).length]).toEqual([[], 2]); const l = await unpaid(), both = l.map((x) => ({ id: randomUUID(), slips: [x.id], currency: "NGN" as const, amount: Number(x.net), paidOn: today(), method: "transfer" as const })); await Promise.all(both.map((b) => recordPay(W(), owner, b))); expect(await spent()).toHaveLength(2);
  });
  it("two different payments at the same moment never pay the same person twice", async () => { await hire(); await approve(); expect((await Promise.allSettled([pay(), pay()])).filter((r) => r.status === "fulfilled")).toHaveLength(1); expect(await spent()).toHaveLength(1); });
  it("tells only those who agreed, once, outside the shared inbox, and not after it was taken out", async () => {
    await q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name, from_email) VALUES ($1,'email','simulated','ready','Good Homes','hi@good.test')`, [ws]); await expect(hire("X", { mayMessage: true })).rejects.toMatchObject({ code: "NO_ADDRESS" }); const a = await hire("Musa Bala", { email: "musa@x.test", mayMessage: true }); await hire("Joy", { email: "joy@x.test" }); await approve(); const p = await pay({ tell: true }); expect(p.told).toEqual(["Musa Bala is told by email (simulated, nobody receives it)."]);
    await dispatchQueue(); const m = await q<{ body: string; status: string }>(`SELECT body, status FROM outbound_messages`); expect(m).toHaveLength(1); expect(m[0]).toMatchObject({ status: "sent", body: expect.stringMatching(/^Hello Musa, Good Homes wrote down your pay of ₦100,000 for \w+ \d{4}\./) }); expect(await q(`SELECT 1 FROM inbox_messages`)).toEqual([]);
    await voidPay(ws, owner, p.id); const again = await pay({ tell: true }); await voidPay(ws, owner, again.id); await dispatchQueue(); expect(await q(`SELECT reason FROM outbound_messages WHERE staff_id=$1 AND status='blocked'`, [a])).toEqual([{ reason: "The payment was taken out again" }]);
  });
});

describe("privacy", () => {
  it("only the owner changes pay, and brands stay apart", async () => {
    for (const op of ["staff.save", "payday", "item.add", "item.stop", "advance", "advance.undo", "decide", "slip.cancel", "paid", "paid.undo", "x"]) expect(needed("/api/payroll", "POST", op)).toBe("owner");
    const a = await hire(), other = await seedWorkspace(owner, "Other"), no = { status: 404 }; await advance(a, 100, 100); await approve(); const s = (await unpaid())[0]!; expect([await listStaff(other), await drafts(other), await listSlips(other), await listAdvances(other), await staffOf(other, owner)]).toEqual([[], [], [], [], null]);
    await expect(saveStaff(other, owner, { id: a, name: "x", salary: 1, currency: "NGN", every: "month", startsOn: today() })).rejects.toMatchObject(no); await expect(addItem(other, owner, { staffId: a, name: "x", kind: "add", rateBp: 1 })).rejects.toMatchObject(no); await expect(giveAdvance(other, owner, { id: randomUUID(), staffId: a, amount: 1, back: 1, givenOn: today() })).rejects.toMatchObject(no); await expect(cancelSlip(other, owner, s.id)).rejects.toMatchObject(no);
    await expect(recordPay({ id: other, name: "o" }, owner, { id: randomUUID(), slips: [s.id], currency: "NGN", amount: Number(s.net), paidOn: today(), method: "cash" })).rejects.toMatchObject({ code: "CHANGED" }); const p = await pay(); await expect(voidPay(other, owner, p.id)).rejects.toMatchObject(no); await expect(saveStaff(ws, owner, { userId: randomUUID(), name: "x", salary: 1, currency: "NGN", every: "month", startsOn: today() })).rejects.toMatchObject(no);
  });
  it("no notice, agent or record of changes holds a name with an amount", async () => {
    await hire("Musa Private"); await savePayday(ws, owner, 5); const at = (d: string) => new Date(`${month().from.slice(0, 8)}${d}T12:00:00Z`); expect([await payrollTick(at("04")), await payrollTick(at("05")), await payrollTick(at("06"))]).toEqual([0, 1, 0]); const n = await q1<{ message: string }>(`SELECT message FROM notifications WHERE kind='payroll'`); expect(n!.message).not.toMatch(/Musa|₦|\d/);
    const r = JSON.stringify(await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "commander" }, "payroll_overview", {})); expect(r).toContain('"waitingForApproval":1'); expect(r).not.toMatch(/Musa|₦|10000000/); await approve(); await pay(); expect(JSON.stringify(await q(`SELECT metadata FROM audit_events WHERE action LIKE 'payroll.%'`))).not.toMatch(/Musa|10000000/);
  });
});
