import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { eraseContact, upsertContact } from "@/domain/customers";
import { diagnose } from "@/domain/doctor";
import { detect } from "@/domain/radar";
import { executeTool } from "@/agents/guardian";
import { receiveInbound } from "@/messaging/inbox";
import { cancelOrder, changeOrder, confirmOrder, counterSale, createOrder, getOrder, listOrders, sendOrder, setProgress } from "@/orders/orders";
import { archiveVariant, changeStock, countStock, getVariant, lastCount, listVariants, reorderList, salesReport, trackProduct } from "@/orders/stock";
import { answerQuote, cancelDoc, getDoc, publicDoc } from "@/payments/invoices";
import { recordManual, recordManualRefund, voidManual } from "@/payments/payments";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let ws: string, owner: string, ada: string, bola: string, red: string, blue: string;
const by = () => `user:${owner}`;
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion", "UTC");
  ada = (await upsertContact(ws, "test", { name: "Ada", phone: "+2348030000001" }, "owner")).contact.id; bola = (await upsertContact(ws, "test", { name: "Bola", phone: "+2348030000002" }, "owner")).contact.id;
  await trackProduct(ws, by(), { name: "Gown", price: 2_000_000, options: [{ name: "Red, M", quantity: 1, cost: 1_200_000, lowAt: 0 }, { name: "Blue, L", quantity: 10, price: 2_500_000, lowAt: 3 }] });
  [blue, red] = (await listVariants(ws)).map((v) => v.id) as [string, string];
});
const stock = async (id: string) => { const v = (await getVariant(ws, id)).variant; return [v.on_hand, v.reserved]; };
const order = async (variantId: string, quantity = 1, over: object = {}) => { const o = await createOrder(ws, by(), { contactId: ada, currency: "NGN", items: [{ variantId, quantity, unitPrice: 2_000_000 }], address: "5 Allen Avenue, Ikeja", ...over }); return o.id; };
const token = async (id: string) => (await getDoc(ws, (await getOrder(ws, id)).order.quote_id!)).invoice.public_token;
const send = async (id: string) => { await sendOrder(ws, owner, id, false); return token(id); };
const paid = async (id: string, amount?: number) => { const o = (await getOrder(ws, id)).order; await recordManual(ws, { id: owner, name: "Owner" }, { invoiceId: o.invoice_id!, source: "transfer", amount: amount ?? Number(o.owed), paidAt: new Date().toISOString(), key: randomUUID() }); return (await q1<{ id: string }>(`SELECT id FROM payments WHERE invoice_id=$1 ORDER BY created_at DESC LIMIT 1`, [o.invoice_id!]))!.id; };
const status = async (id: string) => (await getOrder(ws, id)).order.status;
const revenue = async () => (await q<{ status: string; total: string }>(`SELECT status, total::text total FROM commerce_orders WHERE workspace_id=$1`, [ws]));

describe("an order from the chat to the door", () => {
  it("sets stock aside when the customer confirms, takes it when paid, and records one sale", async () => {
    const id = await order(blue, 2), tok = await send(id);
    expect(await stock(blue)).toEqual([10, 0]);
    expect(await publicDoc(tok)).toMatchObject({ order_number: "ORD-0001", address: "5 Allen Avenue, Ikeja", pay_token: null });
    await answerQuote(tok, true);
    expect([await status(id), await stock(blue)]).toEqual(["confirmed", [10, 2]]);
    expect((await publicDoc(tok))!.pay_token).toBeTruthy();
    expect(await revenue()).toEqual([]);
    await expect(answerQuote(tok, true)).rejects.toThrow(/already/);
    await paid(id);
    expect([await status(id), await stock(blue)]).toEqual(["paid", [8, 0]]);
    expect(await revenue()).toEqual([{ status: "paid", total: "40000.00" }]);
    await setProgress(ws, by(), id, "ready"); await setProgress(ws, by(), id, "delivered");
    expect([await status(id), await stock(blue)]).toEqual(["delivered", [8, 0]]);
    await expect(setProgress(ws, by(), id, "ready")).rejects.toThrow(/already/);
    const h = (await getVariant(ws, blue)).history.map((x) => [x.kind, x.change, x.reserve_change, x.who]);
    expect(h).toEqual([["sold", -2, -2, expect.any(String)], ["reserved", 0, 2, "The customer"], ["opening", 10, 0, expect.any(String)]]);
    await expect(q(`UPDATE stock_movements SET change=5`)).rejects.toThrow(/cannot be changed/);
  });

  it("never sells the last one twice, even at the same moment", async () => {
    const orders = await Promise.all([order(red), order(red, 1, { contactId: bola }), order(red)]), toks = [];
    for (const o of orders) toks.push(await send(o));
    const r = await Promise.allSettled([...toks.map((t) => answerQuote(t, true)), counterSale(ws, { id: owner, name: "Owner" }, { key: randomUUID(), currency: "NGN", items: [{ variantId: red, quantity: 1, unitPrice: 2_000_000 }], source: "cash" })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of r) if (x.status === "rejected") expect(String(x.reason.message)).toMatch(/Gown, Red, M is sold out/);
    const v = (await getVariant(ws, red)).variant; expect(v.on_hand - v.reserved).toBe(0);
    // The ones that lost are still open for another choice, and the owner was told.
    const lost = r.slice(0, 3).filter((x) => x.status === "rejected").length;
    expect((await listOrders(ws, "open")).filter((o) => o.status === "new")).toHaveLength(lost);
    expect((await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND message LIKE 'A customer tried to confirm%'`, [ws])).length).toBe(lost);
  });

  it("gives stock back when an order is cancelled or refunded, and ignores a withdrawn part payment", async () => {
    const a = await order(blue, 3); await confirmOrder(ws, by(), a); await cancelOrder(ws, by(), a);
    expect([await status(a), await stock(blue)]).toEqual(["cancelled", [10, 0]]);
    const b = await order(blue, 3); await confirmOrder(ws, by(), b); const p = await paid(b, 1_000_000);
    await voidManual(ws, owner, p, "Wrong customer");
    expect([await status(b), await stock(blue)]).toEqual(["confirmed", [10, 3]]);
    const p2 = await paid(b); await expect(voidManual(ws, owner, p2, "Mistake")).rejects.toThrow(/Record a refund/); expect(await stock(blue)).toEqual([7, 0]);
    await expect(cancelOrder(ws, by(), b)).rejects.toThrow();
    await recordManualRefund(ws, owner, p2, 6_000_000);
    expect([await status(b), await stock(blue)]).toEqual(["cancelled", [10, 0]]);
    // After delivery the goods are not back just because the money is.
    const c = await order(blue, 1); await confirmOrder(ws, by(), c); const p3 = await paid(c); await setProgress(ws, by(), c, "delivered"); await recordManualRefund(ws, owner, p3, 2_000_000);
    expect([await status(c), await stock(blue)]).toEqual(["delivered", [9, 0]]);
    // Cancelling the invoice under Money does the same as cancelling the order.
    const d = await order(blue, 4); await confirmOrder(ws, by(), d); await cancelDoc(ws, by(), (await getOrder(ws, d)).order.invoice_id!);
    expect([await status(d), await stock(blue)]).toEqual(["cancelled", [9, 0]]);
    const sum = (await q1<{ n: number }>(`SELECT sum(change)::int n FROM stock_movements WHERE variant_id=$1`, [blue]))!.n; expect(sum).toBe(9);
  });

  it("holds stock on a deposit, keeps the invoice open after delivery, and locks a confirmed order", async () => {
    const id = await order(blue, 2, { deposit: 1_000_000 }), tok = await send(id);
    await changeOrder(ws, by(), id, { items: [{ variantId: blue, quantity: 1, unitPrice: 2_000_000 }], deposit: 1_000_000 });
    await expect(answerQuote(tok, true)).rejects.toThrow(/changing this order/);
    expect(await status(id)).toBe("new");
    await send(id); await answerQuote(tok, true); await paid(id, 1_000_000);
    expect([await status(id), await stock(blue)]).toEqual(["confirmed", [10, 1]]);
    await expect(changeOrder(ws, by(), id, { items: [{ name: "x", quantity: 1, unitPrice: 1 }] })).rejects.toThrow(/already confirmed/);
    await setProgress(ws, by(), id, "delivered"); expect([await status(id), await stock(blue)]).toEqual(["delivered", [9, 0]]);
    await paid(id); expect([await status(id), await stock(blue)]).toEqual(["delivered", [9, 0]]);
  });

  it("keeps practice orders out of stock and sales, and a simulated chat always makes one", async () => {
    const t = await receiveInbound(ws, "whatsapp", "+2348030000001", "I want the red gown", { simulated: true });
    const o = await createOrder(ws, by(), { contactId: ada, threadId: t.threadId, currency: "NGN", items: [{ variantId: red, quantity: 1, unitPrice: 2_000_000 }] });
    expect(o.test).toBe(true); await confirmOrder(ws, by(), o.id); await paid(o.id);
    expect([await status(o.id), await stock(red), await revenue(), (await salesReport(ws)).items]).toEqual(["paid", [1, 0], [], []]);
  });

  it("keeps brands apart and removes a deleted customer's address", async () => {
    const other = await seedWorkspace(owner, "Other"), id = await order(red);
    await expect(getOrder(other, id)).rejects.toThrow(); await expect(getVariant(other, red)).rejects.toThrow(); await expect(confirmOrder(other, by(), id)).rejects.toThrow();
    await expect(createOrder(other, by(), { contactId: ada, currency: "NGN", items: [{ name: "x", quantity: 1, unitPrice: 1 }] })).rejects.toThrow();
    const c = (await upsertContact(other, "test", { phone: "+2348030000009" }, "owner")).contact.id;
    await expect(createOrder(other, by(), { contactId: c, currency: "NGN", items: [{ variantId: red, quantity: 1, unitPrice: 1 }] })).rejects.toThrow();
    await eraseContact(ws, by(), ada); expect((await getOrder(ws, id)).order).toMatchObject({ contact_id: null, address: null });
  });
});

describe("the counter and the shelf", () => {
  const sale = (over: object = {}) => ({ key: randomUUID(), currency: "NGN", items: [{ variantId: blue, quantity: 2, unitPrice: 2_500_000 }], source: "cash", ...over });
  it("records a counter sale once under the seller's name, and only a manager changes the price", async () => {
    const s = sale(), who = { id: owner, name: "owner@example.test" };
    const [a, b] = await Promise.all([counterSale(ws, who, s), counterSale(ws, who, s)]); const c = await counterSale(ws, who, s);
    expect(new Set([a.id, b.id, c.id]).size).toBe(1);
    expect([await status(a.id), await stock(blue), await revenue()]).toEqual(["delivered", [8, 0], [{ status: "paid", total: "50000.00" }]]);
    for (const x of [sale({ discount: 100 }), sale({ items: [{ variantId: blue, quantity: 1, unitPrice: 1 }] }), sale({ items: [{ name: "Anything", quantity: 1, unitPrice: 500 }] })]) await expect(counterSale(ws, who, x, false)).rejects.toThrow(/saved price/);
    await counterSale(ws, who, sale({ discount: 1_000_000, items: [{ variantId: red, quantity: 1, unitPrice: 2_000_000 }] }), true);
    const r = await salesReport(ws);
    expect(r.items.map((i) => [i.name, i.units, Number(i.sales)])).toEqual([["Gown, Blue, L", 2, 5_000_000], ["Gown, Red, M", 1, 1_000_000]]);
    expect(r.staff).toMatchObject([{ orders: 2 }]); expect(Number(r.staff[0]!.sales)).toBe(6_000_000);
    expect(r.profit.map((p) => [Number(p.known), Number(p.cost)])).toEqual([[1_000_000, 1_200_000]]); // only the red gown has a cost
  });
  it("counts, notices a sale made during the count, and explains every difference", async () => {
    await changeStock(ws, by(), blue, { kind: "received", quantity: 5 }); await expect(changeStock(ws, by(), blue, { kind: "removed", quantity: 1 })).rejects.toThrow(/Say why/);
    await changeStock(ws, by(), blue, { kind: "removed", quantity: 1, reason: "Torn" });
    expect(await countStock(ws, by(), [{ id: blue, counted: 12, seen: 14 }, { id: red, counted: 1, seen: 1 }])).toEqual({ matched: 1, changed: 1, again: [] });
    expect(await countStock(ws, by(), [{ id: blue, counted: 14, seen: 14 }])).toEqual({ matched: 0, changed: 0, again: ["Gown, Blue, L"] });
    expect(await lastCount(ws)).toMatchObject({ matched: 1, total: 2 });
    expect((await getVariant(ws, blue)).history.slice(0, 3).map((h) => [h.kind, h.change, h.reason])).toEqual([["count", -2, "Counted 12, recorded 14"], ["removed", -1, "Torn"], ["received", 5, null]]);
  });
  it("warns once when stock gets low, suggests how much to buy, and tells Radar and the Doctor", async () => {
    const who = { id: owner, name: "o" };
    await counterSale(ws, who, sale({ items: [{ variantId: blue, quantity: 7, unitPrice: 2_500_000 }] })); await counterSale(ws, who, sale({ items: [{ variantId: blue, quantity: 1, unitPrice: 2_500_000 }] }));
    expect(await q(`SELECT message FROM notifications WHERE kind='stock' AND workspace_id=$1`, [ws])).toEqual([{ message: "Gown, Blue, L is running low: 3 left." }]);
    expect(await reorderList(ws)).toMatchObject([{ id: blue, free: 2, sold30: 8, daysLeft: 1, order: 33, low: true }]);
    expect((await detect(ws)).map((d) => d.key)).toContain("low_stock");
    expect((await diagnose(ws)).checks.find((c) => c.id === "stock")).toMatchObject({ status: "healthy" });
    await counterSale(ws, who, sale({ items: [{ variantId: blue, quantity: 2, unitPrice: 2_500_000 }] }));
    expect((await diagnose(ws)).checks.find((c) => c.id === "stock")).toMatchObject({ status: "problem", finding: "Sold out: Gown, Blue, L." });
  });
  it("does not drop an item that is promised, and names every option", async () => {
    const id = await order(blue); await confirmOrder(ws, by(), id); await expect(archiveVariant(ws, by(), blue)).rejects.toThrow(/promised/);
    await expect(trackProduct(ws, by(), { name: "Cap", price: 100, options: [{ name: "", quantity: 1 }, { name: "Black", quantity: 1 }] })).rejects.toThrow(/name/);
    await expect(trackProduct(ws, by(), { name: "Cap", price: 100, options: [{ name: "Black", quantity: 1 }, { name: "black", quantity: 1 }] })).rejects.toThrow(/same name/);
  });
});

describe("agents", () => {
  const run = (agent: string, tool: string, input: unknown = {}) => executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent }, tool, input);
  it("draft at saved prices, never touch stock, and stop at what is left", async () => {
    const d = await run("commerce", "order_draft", { contactId: ada, items: [{ itemId: blue, quantity: 2 }] });
    expect(d).toMatchObject({ status: "ok", result: { data: { status: "new", total: "₦50,000" } } }); expect(await stock(blue)).toEqual([10, 0]);
    expect(await run("commerce", "order_draft", { contactId: ada, items: [{ itemId: red, quantity: 2 }] })).toMatchObject({ status: "error", error: expect.stringContaining("Only 1") });
    expect((await run("commerce", "order_draft", { contactId: ada, items: [{ itemId: red, quantity: 1, unitPrice: 1 }] })).status).not.toBe("ok");
    expect(await run("support", "stock_levels", { search: "red" })).toMatchObject({ status: "ok", result: { data: [{ item: "Gown, Red, M", canSell: 1, price: "₦20,000" }] } });
  });
});
