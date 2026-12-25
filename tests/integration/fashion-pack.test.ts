import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { executeTool } from "@/agents/guardian";
import { eraseContact, exportContact, upsertContact } from "@/domain/customers";
import { SITE_TEMPLATES } from "@/domain/sites";
import { detect } from "@/domain/radar";
import { receiveInbound } from "@/messaging/inbox";
import { cancelOrder, confirmOrder, createOrder, getOrder, listOrders, sendOut, setPlan, setProgress, setStep, tellCustomer } from "@/orders/orders";
import { addFashion, addSamples, FASHION, getPack, getSizes, listReplies, removeReply, removeSamples, saveReply, saveSizes } from "@/orders/packs";
import { today } from "@/orders/today";
import { getDoc, publicDoc } from "@/payments/invoices";
import { recordManual } from "@/payments/payments";
import { moneySummary } from "@/payments/records";
import { reminderTick } from "@/payments/reminders";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let ws: string, owner: string, ada: string;
const by = () => `user:${owner}`, day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const setup = (over: object = {}) => addFashion(ws, owner, { steps: FASHION.steps, depositPercent: 50, ...over });
const order = async (over: object = {}) => (await createOrder(ws, by(), { contactId: ada, currency: "NGN", items: [{ name: "Ankara gown", quantity: 1, unitPrice: 4_000_000 }], deposit: 2_000_000, readyBy: day(5), workNote: "Cream lining", ...over })).id;
const confirmed = async (over: object = {}) => { const id = await order(over); await confirmOrder(ws, by(), id); return id; };
const inv = async (id: string) => (await getDoc(ws, (await getOrder(ws, id)).order.invoice_id!)).invoice;
const pay = async (id: string, amount: number) => recordManual(ws, { id: owner, name: "Owner" }, { invoiceId: (await getOrder(ws, id)).order.invoice_id!, source: "transfer", amount, paidAt: new Date().toISOString(), key: randomUUID() });
const whatsapp = async (provider = "simulated") => { await q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp',$2,'ready','Ada')`, [ws, provider]); };
const out = () => q<{ invoice_kind: string; body: string }>(`SELECT invoice_kind, body FROM outbound_messages ORDER BY queued_at`);
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion", "UTC");
  ada = (await upsertContact(ws, "test", { name: "Ada Obi", phone: "+2348030000001" }, "owner")).contact.id;
});

describe("setting up the pack", () => {
  it("adds drafts once, switches nothing on, and keeps the owner's own changes", async () => {
    expect(await setup()).toEqual({ added: true });
    expect(await listReplies(ws)).toHaveLength(FASHION.replies.length);
    expect(await q1(`SELECT count(*)::int n, bool_and(status='draft') d FROM message_templates WHERE workspace_id=$1`, [ws])).toEqual({ n: 7, d: true });
    expect(await q1(`SELECT status FROM custom_agents WHERE workspace_id=$1 AND handle='fashion-desk'`, [ws])).toEqual({ status: "draft" });
    expect(await q1(`SELECT reminders_on, receipts_on, reminder_days FROM payment_settings WHERE workspace_id=$1`, [ws])).toEqual({ reminders_on: false, receipts_on: false, reminder_days: [-1, 0, 3] });
    expect(await q(`SELECT 1 FROM messaging_channels`)).toHaveLength(0); expect(await out()).toHaveLength(0);
    const [a, b] = await listReplies(ws); await saveReply(ws, { id: a!.id, title: a!.title, body: "My own words" }); await removeReply(ws, b!.id);
    expect(await setup({ steps: ["Sewing"], depositPercent: 70 })).toEqual({ added: false });
    expect(await getPack(ws)).toEqual({ steps: ["Sewing"], depositPercent: 70 });
    expect((await listReplies(ws)).map((r) => r.body)).toContain("My own words"); expect(await listReplies(ws)).toHaveLength(FASHION.replies.length - 1);
    await expect(setup({ steps: ["Sewing", "sewing"] })).rejects.toThrow(); await expect(setup({ depositPercent: 101 })).rejects.toThrow();
  });
  it("does not change reminders the owner already set", async () => {
    await q(`INSERT INTO payment_settings(workspace_id, reminders_on, reminder_days) VALUES ($1,true,'{7}')`, [ws]); await setup();
    expect(await q1(`SELECT reminders_on, reminder_days FROM payment_settings WHERE workspace_id=$1`, [ws])).toEqual({ reminders_on: true, reminder_days: [7] });
  });
  it("says nothing in ready texts that promises a payment, price or discount", () => {
    const all = JSON.stringify([FASHION.replies, SITE_TEMPLATES.fashion!.build("Ada", [])]);
    expect(all).not.toMatch(/payment (is )?(received|confirmed)|discount|₦|guarantee/i);
  });
  it("only a manager sets it up; staff may move an order along but not message a customer", () => {
    for (const op of ["fashion", "samples.add", "samples.remove", "reply.save", "reply.remove"]) expect(needed("/api/packs", "POST", op)).toBe("manager");
    expect(needed("/api/packs", "POST", "sizes")).toBe("editor");
    for (const op of ["step", "plan", "out"]) expect(needed("/api/orders", "POST", op)).toBe("editor");
    expect(needed("/api/orders", "POST", "tell")).toBe("manager");
  });
});

describe("making the order", () => {
  beforeEach(async () => { await setup(); });
  it("goes from deposit to delivery, and the customer sees the stage but not the team's notes", async () => {
    const id = await confirmed(); await pay(id, 2_000_000);
    expect(await inv(id)).toMatchObject({ due_on: day(5), status: "part_paid" });
    await setStep(ws, by(), id, "Sewing");
    const seen = (await publicDoc((await inv(id)).public_token))!;
    expect(seen).toMatchObject({ order_step: "Sewing", order_status: "confirmed", ready_by: day(5) }); expect(JSON.stringify(seen)).not.toContain("Cream lining");
    await expect(setStep(ws, by(), id, "Embroidery")).rejects.toThrow(/not in your list/);
    await expect(sendOut(ws, by(), id, null)).rejects.toThrow(/ready first/);
    await setProgress(ws, by(), id, "ready"); expect((await getOrder(ws, id)).order.step).toBeNull();
    await expect(setStep(ws, by(), id, "Sewing")).rejects.toThrow(/not ready yet/);
    await sendOut(ws, by(), id, "Musa 0803"); expect(await publicDoc((await inv(id)).public_token)).toMatchObject({ order_status: "ready", courier: "Musa 0803" });
    await pay(id, 2_000_000); await setProgress(ws, by(), id, "delivered"); expect((await getOrder(ws, id)).order.status).toBe("delivered");
    await expect(setPlan(ws, by(), id, { readyBy: day(9), workNote: null })).rejects.toThrow(/already delivered/);
  });
  it("moves the due date with the promised date and never the price", async () => {
    const id = await order(); await expect(setPlan(ws, by(), id, { readyBy: day(8), workNote: null })).rejects.toThrow(/Use Edit/);
    await confirmOrder(ws, by(), id); await setPlan(ws, by(), id, { readyBy: day(8), workNote: "Two pockets" });
    expect(await inv(id)).toMatchObject({ due_on: day(8), total: "4000000" });
    await expect(setPlan(ws, by(), id, { readyBy: "2027-02-31", workNote: null })).rejects.toThrow();
    await expect(setPlan(ws, by(), id, { readyBy: day(8), workNote: null, total: 1 })).rejects.toThrow();
  });
  it("does not chase the balance before the order is ready, but does chase a missing deposit", async () => {
    await whatsapp(); await receiveInbound(ws, "whatsapp", "+2348030000001", "Hello", { simulated: true, author: "contact" } as never).catch(() => null);
    await q(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at) VALUES ($1,$2,'whatsapp','open',now()) ON CONFLICT DO NOTHING`, [ws, ada]);
    await q(`UPDATE payment_settings SET reminders_on=true WHERE workspace_id=$1`, [ws]);
    const noon = new Date(`${day(0)}T12:00:00Z`), paidPart = await confirmed({ readyBy: day(0) }), unpaid = await confirmed({ readyBy: day(0) });
    await pay(paidPart, 2_000_000); await q(`UPDATE invoices SET sent_at=now() - interval '3 days'`); await q(`DELETE FROM outbound_messages`);
    await reminderTick(noon); const numbers = [(await inv(paidPart)).number, (await inv(unpaid)).number];
    let sent = (await out()).map((m) => m.body).join("\n"); expect(sent).not.toContain(numbers[0]); expect(sent).toContain(numbers[1]);
    await setProgress(ws, by(), paidPart, "ready"); await q(`DELETE FROM invoice_reminders`); await q(`DELETE FROM outbound_messages`);
    await reminderTick(noon); sent = (await out()).map((m) => m.body).join("\n"); expect(sent).toContain(numbers[0]);
  });
  it("counts the balance from the day it is finished when that is later than promised", async () => {
    const id = await confirmed(); await pay(id, 2_000_000); await q(`UPDATE open_orders SET ready_by=$2 WHERE id=$1`, [id, day(-6)]); await q(`UPDATE invoices SET due_on=$1 WHERE status='part_paid'`, [day(-6)]);
    await setProgress(ws, by(), id, "ready"); expect((await inv(id)).due_on).toBe((await q1<{ d: string }>(`SELECT to_char((now() AT TIME ZONE 'UTC')::date,'YYYY-MM-DD') d`))!.d);
  });
  it("tells the customer only when a person asks, only what is true now, and once", async () => {
    await whatsapp(); await q(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at) VALUES ($1,$2,'whatsapp','open',now())`, [ws, ada]);
    const id = await confirmed(); await setStep(ws, by(), id, "Fitting"); expect((await out()).filter((m) => m.invoice_kind.startsWith("order_"))).toHaveLength(0);
    await expect(tellCustomer(ws, id, "order_ready")).rejects.toThrow(/changed/);
    expect(await tellCustomer(ws, id, "order_fitting")).toMatchObject({ sent: true }); await expect(tellCustomer(ws, id, "order_fitting")).rejects.toThrow(/last hour/);
    const m = (await out()).filter((x) => x.invoice_kind === "order_fitting"); expect(m).toHaveLength(1); expect(m[0]!.body).toMatch(/^Hello Ada, your order ORD-0001 from Ada Fashion is ready for fitting/); expect(m[0]!.body).not.toContain("{{");
    await setStep(ws, by(), id, null); await expect(tellCustomer(ws, id, "order_fitting")).rejects.toThrow(/changed/);
  });
  it("never messages a real person about a practice order", async () => {
    await whatsapp("meta_cloud"); await q(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at) VALUES ($1,$2,'whatsapp','open',now())`, [ws, ada]);
    const id = await confirmed({ test: true }); await setProgress(ws, by(), id, "ready");
    expect(await tellCustomer(ws, id, "order_ready")).toMatchObject({ sent: false }); expect(await out()).toHaveLength(0);
  });
});

describe("measurements", () => {
  const sizes = () => ({ contactId: ada, unit: "in" as const, sizes: [{ name: "Waist", value: 30.5 }], note: "Loose" });
  it("belong to one brand, are exported and erased with the customer, and stay out of the log and the agents", async () => {
    await setup(); await saveSizes(ws, by(), sizes()); expect(await getSizes(ws, ada)).toMatchObject({ unit: "in", sizes: [{ name: "Waist", value: 30.5 }], note: "Loose" });
    const other = await seedWorkspace(owner, "Other"); expect(await getSizes(other, ada)).toBeNull(); await expect(saveSizes(other, by(), sizes())).rejects.toThrow(/not found/i);
    expect(JSON.stringify(await exportContact(ws, ada))).toContain("30.5"); expect(JSON.stringify(await q(`SELECT * FROM audit_events`))).not.toContain("30.5");
    const id = await confirmed(); await q(`UPDATE open_orders SET ready_by=$2 WHERE id=$1`, [id, day(1)]);
    const seen = JSON.stringify([await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "support" }, "orders_list", {}), await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "support" }, "crm_find_contacts", { query: "Ada" })]);
    expect(seen).toContain("promisedFor"); expect(seen).not.toMatch(/30\.5|Cream lining/);
    await eraseContact(ws, by(), ada); expect(await q(`SELECT 1 FROM customer_measurements`)).toHaveLength(0); expect((await getOrder(ws, id)).order.work_note).toBeNull();
  });
});

describe("example orders", () => {
  it("are labelled, count nowhere, use no real number, and leave nothing behind", async () => {
    await expect(addSamples(ws, by())).rejects.toThrow(/fashion pack first/); await setup();
    const count = () => q1(`SELECT (SELECT count(*)::int FROM contacts) c, (SELECT count(*)::int FROM invoices) i, (SELECT count(*)::int FROM invoice_versions) v, (SELECT count(*)::int FROM open_orders) o, (SELECT count(*)::int FROM open_order_items) t, (SELECT count(*)::int FROM commerce_orders) s, (SELECT count(*)::int FROM stock_movements) m, (SELECT count(*)::int FROM outbound_messages) x, (SELECT count(*)::int FROM payments) p`);
    const real = await order(), before = await count(); await addSamples(ws, by()); await expect(addSamples(ws, by())).rejects.toThrow(/already there/);
    const l = (await listOrders(ws)).filter((o) => o.sample_name); expect(l.map((o) => [o.number, o.test, o.status]).sort()).toEqual([["SAMPLE-1", true, "new"], ["SAMPLE-2", true, "confirmed"], ["SAMPLE-3", true, "ready"]]);
    const t = await today(ws, "UTC"); expect([t.count.making, t.count.ready, t.count.deposit, t.owed]).toEqual([0, 0, 0, []]); expect(t.groups.ready).toHaveLength(1);
    expect(await moneySummary(ws)).toEqual({ debt: [], moved: [] });
    // Even after someone practised a payment on one.
    await pay(l.find((o) => o.number === "SAMPLE-2")!.id, 100_000);
    expect(await removeSamples(ws, by())).toEqual({ removed: 3 }); expect(await count()).toEqual(before);
    expect((await getOrder(ws, await order())).order.number).toBe("ORD-0002"); expect((await getOrder(ws, real)).order.number).toBe("ORD-0001");
  });
  it("cannot be real orders", async () => { const id = await order(); await expect(q(`UPDATE open_orders SET sample_name='x' WHERE id=$1`, [id])).rejects.toThrow(/open_orders_sample/); });
});

describe("today", () => {
  it("sorts the work by what cannot wait and never shows another brand's", async () => {
    await setup(); const late = await confirmed(), soon = await confirmed({ readyBy: day(2) }), far = await confirmed({ readyBy: day(20) }), fresh = await order(), gone = await confirmed();
    await q(`UPDATE open_orders SET ready_by=$2 WHERE id=$1`, [late, day(-2)]); await pay(soon, 2_000_000); await cancelOrder(ws, by(), gone);
    const t = await today(ws, "UTC"), ids = (l: { id: string }[]) => l.map((o) => o.id);
    expect([ids(t.groups.late), ids(t.groups.soon), ids(t.groups.deposit), ids(t.groups.answer)]).toEqual([[late], [soon], [far], [fresh]]);
    expect(t.count).toMatchObject({ making: 3, late: 1, deposit: 2 }); expect(t.owed).toEqual([{ currency: "NGN", amount: 10_000_000 }]);
    expect((await detect(ws)).find((f) => f.key === "late_orders")).toMatchObject({ title: "Finish 1 order that is late" });
    const other = await today(await seedWorkspace(owner, "Other"), "UTC"); expect([other.count.making, other.owed]).toEqual([0, []]);
  });
});
