import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { upsertContact } from "@/domain/customers";
import { moneyFinder } from "@/domain/money-finder";
import { detect } from "@/domain/radar";
import { receiveInbound } from "@/messaging/inbox";
import { setPlan } from "@/orders/orders";
import { answerQuote, createDoc, getDoc, invoiceFromQuote, publicDoc, saveDoc } from "@/payments/invoices";
import { recordManual, voidManual } from "@/payments/payments";
import { moneySummary, saveSettings } from "@/payments/records";
import { remind, reminderTick, sendDoc } from "@/payments/reminders";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let ws: string, owner: string, ada: string;
const PHONE = "+2348030000001", day = (n: number) => DateTime.utc().plus({ days: n }).toISODate()!, at = (d: string) => new Date(`${d}T10:00:00Z`);
const plan = (days: string[], amount = 100_000) => days.map((on) => ({ on, amount }));
const doc = async (content: object, kind = "invoice") => { const { id } = await createDoc(ws, "t", { kind, contactId: ada, currency: "NGN", content: { items: [{ name: "Plot", quantity: 1, unitPrice: 400_000 }], ...content } }); await sendDoc(ws, owner, id, false); return id; };
const pay = (id: string, amount: number) => recordManual(ws, { id: owner, name: "Ada" }, { invoiceId: id, source: "cash", amount, paidAt: new Date().toISOString(), key: randomUUID() });
const now = async (id: string) => { const i = (await getDoc(ws, id)).invoice; return [i.status, Number(i.received), i.due_on]; };
const msgs = () => q<{ body: string; status: string }>(`SELECT body, status FROM outbound_messages WHERE invoice_kind='reminder' ORDER BY queued_at`);
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes", "UTC"); ada = (await upsertContact(ws, "t", { name: "Ada Obi", phone: PHONE }, "owner")).contact.id;
  await q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','WhatsApp')`, [ws]); await receiveInbound(ws, "whatsapp", PHONE, "Hello", { simulated: false });
});

describe("agreed parts", () => {
  it("move the due date to the next unpaid part, whatever sizes are paid, and back when a record is taken out", async () => {
    const id = await doc({ deposit: 100_000, dueOn: day(-1), plan: plan([day(30), day(60), day(90)]) }); expect(await now(id)).toEqual(["sent", 0, day(-1)]);
    await pay(id, 60_000); expect(await now(id)).toEqual(["part_paid", 60_000, day(-1)]); const p = await pay(id, 190_000); expect(await now(id)).toEqual(["part_paid", 250_000, day(60)]);
    await voidManual(ws, owner, p.id, "Typed twice"); expect(await now(id)).toEqual(["part_paid", 60_000, day(-1)]);
    await pay(id, 340_000); expect((await now(id)).slice(0, 2)).toEqual(["paid", 400_000]);
    expect(await q(`SELECT total::float8 total FROM commerce_orders`)).toEqual([{ total: 4000 }]); // one sale, when all of it is paid
  });
  it("count only the late parts as late, everywhere", async () => {
    const id = await doc({ plan: plan([day(-40), day(-5), day(20), day(50)]) }); await pay(id, 30_000);
    expect((await moneySummary(ws)).debt).toMatchObject([{ total: "370000", d60: "70000", d30: "100000", not_due: "200000", older: "0", n: 1 }]);
    expect((await detect(ws)).find((f) => f.key === "late_invoices")!.title).toBe("Collect ₦1,700 that is overdue"); expect((await moneyFinder(ws))[0]).toMatchObject({ amount: "₦1,700" });
  });
  it("refuse wrong sums, and carry over from an accepted quote and to a corrected invoice", async () => {
    await expect(doc({ plan: plan([day(1), day(2)]) })).rejects.toMatchObject({ code: "BAD_PLAN" });
    const parts = plan([day(10), day(40), day(70), day(100)]), quote = await doc({ plan: parts }, "quote"); await answerQuote((await getDoc(ws, quote)).invoice.public_token, true);
    const { id } = await invoiceFromQuote(ws, "t", quote); await sendDoc(ws, owner, id, false); expect(await now(id)).toEqual(["sent", 0, day(10)]); await pay(id, 100_000);
    await saveDoc(ws, "t", id, { items: [{ name: "Plot", quantity: 1, unitPrice: 300_000 }], plan: plan([day(10), day(45), day(75)]) }); expect((await now(id))[2]).toBe(day(40)); // the customer still has the old one
    await sendDoc(ws, owner, id, false); expect(await now(id)).toEqual(["part_paid", 100_000, day(45)]); expect((await publicDoc((await getDoc(ws, id)).invoice.public_token))!.plan).toHaveLength(3);
  });
});

it("moving an order's promised date never moves agreed parts", async () => {
  const id = await doc({ plan: plan([day(10), day(40), day(70), day(100)]) }); await q(`INSERT INTO open_orders(workspace_id, number, contact_id, status, currency, subtotal, invoice_id, created_by) VALUES ($1,'ORD-1',$2,'confirmed','NGN',400000,$3,'t')`, [ws, ada, id]);
  const o = (await q1<{ id: string }>(`SELECT id FROM open_orders`))!.id; await setPlan(ws, "t", o, { readyBy: day(5), workNote: null }); expect((await now(id))[2]).toBe(day(10));
});

describe("reminders for parts", () => {
  const setup = () => saveSettings(ws, owner, { remindersOn: true, receiptsOn: false, reminderDays: [-1, 0, 3], payDetails: null });
  it("go out for each part, name what is due by then, and stop when that part is paid", async () => {
    await setup(); const id = await doc({ plan: plan(["2026-03-10", "2026-04-10", "2026-05-10", "2026-06-10"]) }); await q(`UPDATE invoices SET sent_at='2026-03-01'`); await q(`UPDATE inbox_threads SET last_inbound_at=now()`);
    await reminderTick(at("2026-03-09")); expect((await msgs())[0]!.body).toContain("₦1,000 for INV-0001 is due tomorrow"); expect(await reminderTick(at("2026-03-09"))).toBe(0); await q(`UPDATE outbound_messages SET status='sent'`);
    // The first part stays unpaid, so the second one's reminder names both.
    await reminderTick(at("2026-04-09")); expect((await msgs()).at(-1)!.body).toContain("₦1,000 for INV-0001 is due since 10 Mar 2026"); await reminderTick(at("2026-04-10")); expect((await msgs()).at(-1)!.body).toContain("₦2,000 for INV-0001 is due since 10 Mar 2026");
    // Money comes in while a reminder waits: its amount is no longer right.
    await pay(id, 200_000); expect((await msgs()).map((m) => m.status)).toEqual(["sent", "skipped", "skipped"]); expect(await reminderTick(at("2026-04-13"))).toBe(0); await reminderTick(at("2026-05-10")); expect((await msgs()).at(-1)!.body).toContain("₦1,000 for INV-0001 is due today");
  });
  it("never repeat on one day", async () => { const id = await doc({ plan: plan([day(0), day(30), day(60), day(90)]) }); expect((await remind(ws, id, "manual", day(0))).queued).toBe(true); expect((await remind(ws, id, "schedule", day(0))).queued).toBe(false); });
});

it("an agent can only draft equal parts, and an approval covers exactly those dates and amounts", async () => {
  const p = (await q1<{ id: string }>(`INSERT INTO products(workspace_id, name, kind, price, currency) VALUES ($1,'Plot','other',4000,'NGN') RETURNING id`, [ws]))!.id, ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "sales" as const };
  const r = (await executeTool(ctx, "invoice_draft", { kind: "invoice", contactId: ada, items: [{ productId: p, quantity: 1 }], instalments: { count: 4, firstOn: day(30), every: "month" } })) as { status: string; result: { data: { invoiceId: string } } }; expect(r.status).toBe("ok");
  const id = r.result.data.invoiceId, d = (await executeTool(ctx, "invoice_details", { invoiceId: id })) as { result: { data: { number: string; customer: string; total: string; instalments: string } } }, x = d.result.data;
  expect(x.instalments.split(", ")).toHaveLength(4); expect(x.instalments).toContain(`${day(30)}: ₦1,000`); expect((await getDoc(ws, id)).invoice.status).toBe("draft");
  const ask = await executeTool(ctx, "invoice_send", { invoiceId: id, number: x.number, customer: x.customer, total: x.total, instalments: x.instalments }); expect(ask.status).toBe("needs_approval"); expect((await getDoc(ws, id)).invoice.status).toBe("draft");
});
