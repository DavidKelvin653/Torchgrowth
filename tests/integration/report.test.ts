import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { recordOrder } from "@/domain/commerce";
import { upsertContact } from "@/domain/customers";
import { counterSale } from "@/orders/orders";
import { listVariants, trackProduct } from "@/orders/stock";
import { addBill, billsTick, changeBill, listRepeats, openBills, payBill, removeBill, stopRepeat } from "@/payments/bills";
import { cancelDoc, createDoc, saveDoc } from "@/payments/invoices";
import { sendDoc } from "@/payments/reminders";
import { recordManual, recordManualRefund } from "@/payments/payments";
import { approvePay, drafts, listSlips, recordPay, saveStaff } from "@/payments/payroll";
import { addExpense, listExpenses, moneySummary, removeExpense } from "@/payments/records";
import { changed, monthPlus, monthReport, reportCsv, reportTick, savedReport, thisMonth } from "@/payments/report";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let ws: string, owner: string, ada: string;
const W = () => ({ id: ws, timezone: "UTC" }), now = thisMonth("UTC"), last = monthPlus(now, -1), iso = (n = 0) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), start = `${now}-01`;
const bill = async (o: object = {}) => { const id = randomUUID(); await addBill(ws, owner, { id, supplier: "Landlord", category: "Rent", currency: "NGN", amount: 1_200_000, dueOn: iso(), ...o }); return id; };
const pay = (id: string, amount: number, key = randomUUID(), paidOn = iso()) => payBill(ws, owner, { key, id, amount, paidOn });
const spend = (category: string, amount: number, spentOn = iso()) => addExpense(ws, owner, { spentOn, amount, currency: "NGN", category });
const content = (unitPrice: number, taxRate = 0) => ({ items: [{ name: "Work", quantity: 1, unitPrice }], taxRate });
const invoice = async (total: number, o: object = {}) => { const { id } = await createDoc(ws, `user:${owner}`, { kind: "invoice", contactId: ada, currency: "NGN", content: { ...content(total), dueOn: iso(5) }, ...o }); await sendDoc(ws, owner, id, false); return id; };
const got = (invoiceId: string, amount: number) => recordManual(ws, { id: owner, name: "Owner" }, { invoiceId, source: "transfer", amount, paidAt: new Date().toISOString(), key: randomUUID() });
const fig = async (month = now) => (await monthReport(W(), month)).figures[0]!;
/** Versions are locked, so the clock of the test moves them with the lock off. */
const sentOn = async (id: string, at: string) => { await q(`ALTER TABLE invoice_versions DISABLE TRIGGER invoice_version_lock`); await q(`UPDATE invoice_versions SET sent_at=$2 WHERE invoice_id=$1`, [id, at]); await q(`ALTER TABLE invoice_versions ENABLE TRIGGER invoice_version_lock`); };
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion", "UTC"); ada = (await upsertContact(ws, "test", { name: "Ada", phone: "+2348030000001" }, "owner")).contact.id; });

describe("bills", () => {
  it("are paid in parts, never beyond what is left, and once for one tap", async () => {
    const id = await bill(), key = randomUUID(); await addBill(ws, owner, { id, supplier: "Landlord", category: "Rent", currency: "NGN", amount: 1_200_000, dueOn: iso() }); expect(await openBills(ws)).toHaveLength(1);
    expect(await Promise.all([pay(id, 200_000, key), pay(id, 200_000, key)])).toEqual([{ left: 1_000_000 }, { left: 1_000_000 }]); await expect(pay(id, 1_000_001)).rejects.toThrow(/₦10,000 is left/);
    const r = await Promise.allSettled([pay(id, 1_000_000), pay(id, 1_000_000)]); expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1); expect(await openBills(ws)).toEqual([]);
    expect((await listExpenses(ws)).map((e) => [e.category, e.amount, e.note])).toEqual([["Rent", "1000000", "Landlord"], ["Rent", "200000", "Landlord"]]); await expect(removeBill(ws, owner, id)).rejects.toThrow(/Remove its payment/); await expect(changeBill(ws, owner, id, 5)).rejects.toThrow(/already paid/);
    for (const e of await listExpenses(ws)) await removeExpense(ws, owner, e.id); expect((await openBills(ws))[0]).toMatchObject({ paid: "0" }); await removeBill(ws, owner, id); expect(await openBills(ws)).toEqual([]);
    await expect(pay(await bill(), 1, randomUUID(), iso(1))).rejects.toThrow(/earlier day/); await expect(bill({ dueOn: "2026-02-31" })).rejects.toMatchObject({ name: "ZodError" });
  });
  it("repeat by themselves, single even when two workers run, and follow the last amount", async () => {
    await bill({ every: "week", dueOn: iso(-8), supplier: "Power", category: "Power and fuel" }); expect((await openBills(ws)).map((b) => b.due_on)).toEqual([iso(-8), iso(-1), iso(6)]);
    await Promise.all([billsTick(), billsTick()]); expect(await openBills(ws)).toHaveLength(3); await changeBill(ws, owner, (await openBills(ws))[2]!.id, 777); expect((await listRepeats(ws))[0]).toMatchObject({ amount: "777", made: 3 });
    await q(`UPDATE bill_repeats SET starts_on=starts_on-7`); await billsTick(); expect((await openBills(ws)).length).toBe(3); await q(`UPDATE bill_repeats SET starts_on=starts_on+14`); await billsTick(); const l = await openBills(ws); expect(l.length).toBeGreaterThanOrEqual(3);
    await stopRepeat(ws, owner, (await listRepeats(ws))[0]!.id); expect(await listRepeats(ws)).toEqual([]); await expect(bill({ every: "month", dueOn: iso(-40) })).rejects.toThrow(/last month/);
  });
  it("are told about once, and only when they are near", async () => {
    await bill({ dueOn: iso(20) }); await billsTick(); const said = () => q<{ message: string }>(`SELECT message FROM notifications WHERE kind='bills'`); expect(await said()).toEqual([]);
    await bill({ dueOn: iso(-1) }); await billsTick(); await billsTick(); expect((await said()).map((m) => m.message)).toEqual(["Landlord, ₦12,000, is late. Open Money, Expenses."]);
  });
  it("belong to one business, and only a manager or the owner changes them", async () => {
    const other = await seedWorkspace(owner, "Other", "UTC"), id = await bill(); await expect(payBill(other, owner, { key: randomUUID(), id, amount: 1, paidOn: iso() })).rejects.toMatchObject({ status: 404 }); await expect(removeBill(other, owner, id)).rejects.toMatchObject({ status: 404 }); expect(await openBills(other)).toEqual([]); expect((await monthReport({ id: other, timezone: "UTC" }, now)).figures).toEqual([]);
    for (const op of ["bill.add", "bill.pay", "bill.change", "bill.remove", "bill.stop"]) expect(needed("/api/payments", "POST", op)).toBe("manager");
  });
});

describe("the monthly report", () => {
  it("shows what was sold, collected, owed, owing and earned", async () => {
    const a = await invoice(1_000_000), b = await invoice(500_000); await got(a, 1_000_000); await got(b, 200_000); await bill({ amount: 300_000 }); await spend("Data and phone", 50_000); await spend("Owner took out", 400_000);
    expect(await fig()).toMatchObject({ currency: "NGN", sold: 1_500_000, collected: 1_200_000, owed: 300_000, late: 0, owe: { bills: 300_000, pay: 0, commission: 0 }, costs: [{ name: "Rent", amount: 300_000 }, { name: "Data and phone", amount: 50_000 }], ownerTook: 400_000, paidOut: 450_000, earned: 1_150_000 });
    // It agrees with the numbers at the top of Money.
    const s = await moneySummary(ws); expect([s.debt[0]!.total, s.moved[0]!.money_in, s.moved[0]!.money_out].map(Number)).toEqual([300_000, 1_200_000, 450_000]);
  });
  it("counts a bill once: when it arrives, not again when it is paid", async () => {
    const id = await bill({ amount: 300_000 }), before = await fig(); expect(before.earned).toBe(-300_000); await pay(id, 300_000); expect(await fig()).toMatchObject({ earned: -300_000, paidOut: 300_000, owe: { bills: 0 } });
  });
  it("shares a year's rent over twelve months", async () => {
    await bill({ every: "year", amount: 1_200_000, dueOn: start }); const r = await monthReport(W(), now); expect(r.shared).toBe(true); expect(r.figures[0]).toMatchObject({ earned: -100_000, owe: { bills: 1_200_000 } }); expect((await monthReport(W(), last)).figures).toEqual([]);
  });
  it("leaves out drafts, quotes, tests and cancelled sales, and gives back refunds", async () => {
    await createDoc(ws, `user:${owner}`, { kind: "invoice", contactId: ada, currency: "NGN", content: content(900) }); const quote = await createDoc(ws, `user:${owner}`, { kind: "quote", contactId: ada, currency: "NGN", content: content(900) }); await sendDoc(ws, owner, quote.id, false); await invoice(900, { test: true }); await cancelDoc(ws, `user:${owner}`, await invoice(900));
    expect((await monthReport(W(), now)).figures).toEqual([]);
    const a = await invoice(1000); await got(a, 1000); const p = (await q1<{ id: string }>(`SELECT id FROM payments WHERE invoice_id=$1`, [a]))!; await recordManualRefund(ws, owner, p.id, 300); expect(await fig()).toMatchObject({ sold: 700, collected: 700, owed: 0, earned: 700 });
    await recordManualRefund(ws, owner, p.id, 700); expect((await monthReport(W(), now)).figures).toEqual([]);
  });
  it("counts a paid invoice and a shop sale once each", async () => {
    await got(await invoice(1000), 1000); expect(await q(`SELECT 1 FROM commerce_orders`)).toHaveLength(1);
    await recordOrder(ws, `user:${owner}`, { externalRef: "SHOP-1", status: "paid", total: 25.5, currency: "NGN", items: [], occurredAt: new Date().toISOString() }, "owner_entered", ada); expect(await fig()).toMatchObject({ sold: 3550, collected: 3550, owed: 0 });
  });
  it("keeps a sale in the month it was first sent, whatever is corrected or paid later", async () => {
    const id = await invoice(1000); await sentOn(id, `${last}-10T10:00:00Z`); await saveDoc(ws, `user:${owner}`, id, { ...content(1200), dueOn: iso(5) }); await sendDoc(ws, owner, id, false); await got(id, 1200);
    expect(await fig(last)).toMatchObject({ sold: 1200, collected: 0, owed: 1200 }); expect(await fig(now)).toMatchObject({ sold: 0, collected: 1200, owed: 0 });
  });
  it("takes off tax, and what the goods cost instead of what was bought", async () => {
    await invoice(1000, { content: { ...content(1000, 750), dueOn: iso(5) } }); expect(await fig()).toMatchObject({ sold: 1075, tax: 75, earned: 1000 });
    await trackProduct(ws, `user:${owner}`, { name: "Gown", price: 2_000_000, options: [{ name: "Red", quantity: 10, cost: 1_200_000 }, { name: "Blue", quantity: 10 }] }); const v = await listVariants(ws), red = v.find((x) => x.name === "Red")!, blue = v.find((x) => x.name === "Blue")!, before = (await fig()).sold;
    const sell = (variantId: string, quantity: number, unitPrice: number, discount = 0) => counterSale(ws, { id: owner, name: "Owner" }, { key: randomUUID(), currency: "NGN", items: [{ variantId, quantity, unitPrice }], source: "cash", discount });
    await sell(red.id, 2, 2_000_000, 400_000); await sell(blue.id, 1, 1_000_000); await spend("Stock", 9_000_000);
    const r = await monthReport(W(), now), f = r.figures[0]!; expect(f.sold - before).toBe(4_600_000); expect(f).toMatchObject({ goods: 2_400_000, stockBought: 9_000_000, costs: [] }); expect(f.uncosted).toBe(1_000_000 + before - f.tax); expect(f.earned).toBe(f.sold - f.tax - 2_400_000); expect(r.items).toEqual([{ name: expect.stringContaining("Red"), currency: "NGN", units: 2, sales: 3_600_000, cost: 2_400_000 }]);
  });
  it("counts pay when it is paid, shows approved pay as owed, and keeps the expense tied to payroll", async () => {
    await saveStaff(ws, owner, { name: "Musa", salary: 10_000_000, currency: "NGN", every: "month", startsOn: start }); await approvePay(ws, owner, { decision: "approve", items: (await drafts(ws)).map((d) => ({ staffId: d.staff_id, from: d.from, seen: d.seen })) });
    const net = Number((await listSlips(ws))[0]!.net); expect(await fig()).toMatchObject({ earned: 0, owe: { pay: net } }); await recordPay({ id: ws, name: "Ada" }, owner, { id: randomUUID(), slips: [(await listSlips(ws))[0]!.id], currency: "NGN", amount: net, paidOn: iso(), method: "cash" });
    expect(await fig()).toMatchObject({ earned: -net, owe: { pay: 0 } }); await expect(removeExpense(ws, owner, (await listExpenses(ws))[0]!.id)).rejects.toThrow(/Money, Payroll/);
  });
  it("never adds two currencies together", async () => {
    await invoice(1000); await invoice(50, { currency: "USD" }); expect((await monthReport(W(), now)).figures.map((f) => [f.currency, f.sold])).toEqual([["NGN", 1000], ["USD", 50]]);
  });
  it("is made once by itself on the 1st, without a figure in the message, and a later change shows", async () => {
    await spend("Fuel", 5000, `${last}-10`); await spend("Fuel", 1000, `${monthPlus(last, -1)}-10`); const at = (t: string) => new Date(`${start}T${t}:00Z`);
    expect(await reportTick(at("05:00"))).toBe(0); expect((await Promise.all([reportTick(at("08:00")), reportTick(at("08:00"))])).reduce((a, b) => a + b)).toBe(1); expect(await reportTick(at("09:00"))).toBe(0);
    const m = await q<{ message: string }>(`SELECT message FROM notifications WHERE kind='report'`); expect(m).toHaveLength(1); expect(m[0]!.message).not.toMatch(/₦|\d/);
    await spend("Fuel", 700, `${last}-11`); expect((await savedReport(ws, last))!.data.figures[0]!.earned).toBe(-5000); expect((await fig(last)).earned).toBe(-5700);
    expect(changed(await monthReport(W(), last), await monthReport(W(), monthPlus(last, -1)), "NGN")).toEqual({ diff: -4700, name: "Fuel", by: 4700 }); await expect(monthReport(W(), monthPlus(now, 1))).rejects.toMatchObject({ status: 422 });
    expect(await reportCsv(W(), last)).toContain(`${last},NGN,Earned,-57.00`);
  });
  it("is not given to agents, who see bills only", async () => {
    await bill(); const r = JSON.stringify(await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "commander" }, "bills_overview", {})); expect(r).toContain("Landlord"); expect(r).toContain("₦12,000"); expect(r).not.toMatch(/earned"/);
  });
});
