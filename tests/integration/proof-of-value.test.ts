import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { recordConsent, upsertContact } from "@/domain/customers";
import { recordCart } from "@/domain/commerce";
import { buildBriefing, briefingTick } from "@/domain/briefing";
import { hideItem, moneyFinder } from "@/domain/money-finder";
import { recovered } from "@/domain/recovery";
import { scan } from "@/domain/radar";
import { executeTool } from "@/agents/guardian";
import { receiveInbound, reply } from "@/messaging/inbox";
import { followUpTick, waitingTick } from "@/messaging/service";
import { createDoc, setDisputed } from "@/payments/invoices";
import { recordManual, recordManualRefund } from "@/payments/payments";
import { remind, sendDoc } from "@/payments/reminders";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string, ada: string;
const PHONE = "+2348012345678", day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10), ago = (h: number) => new Date(Date.now() - h * 3600_000);
const contact = async (phone: string, name: string, w = ws) => (await upsertContact(w, "test", { phone, name }, "owner")).contact.id;
async function invoice(over: Record<string, unknown> = {}, dueOn: string | null = day(-5), price = 2_500_000) {
  const { id } = await createDoc(ws, "test", { kind: "invoice", contactId: ada, currency: "NGN", content: { items: [{ name: "Gown", quantity: 1, unitPrice: price }], dueOn }, ...over });
  await sendDoc(ws, owner, id, false); return id;
}
/** Stands in for a real provider having accepted the message at that time. */
const arrived = (hours: number, status = "delivered") => q(`UPDATE outbound_messages SET simulated=false, status=$2, sent_at=$1 WHERE status='queued'`, [ago(hours), status]);
const pay = (invoiceId: string, amount: number, hours = 0) => recordManual(ws, { id: owner, name: "owner@test" }, { invoiceId, source: "transfer", amount, paidAt: ago(hours).toISOString(), key: randomUUID() });
const sums = async (w = ws) => (await recovered(w)).totals.map((t) => [t.currency, t.total, t.payments]);

beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion", "UTC"); other = await seedWorkspace(owner, "Other"); ada = await contact(PHONE, "Ada Obi");
  await q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','WhatsApp')`, [ws]);
});

describe("paid after follow-up", () => {
  const chat = () => receiveInbound(ws, "whatsapp", PHONE, "Hello", { simulated: false });
  it("counts a payment once with its evidence, takes refunds off, and separates payments recorded by hand", async () => {
    await chat(); const id = await invoice();
    expect((await remind(ws, id, "manual", day(-1))).queued).toBe(true); await arrived(30);
    await q(`UPDATE invoice_reminders SET for_date=for_date-1`); expect((await remind(ws, id, "manual", day(0))).queued).toBe(true); await arrived(5);
    const p = await pay(id, 1_000_000, 1);
    expect(await sums()).toEqual([["NGN", 1_000_000, 1]]); // two reminders, one payment
    const r = await recovered(ws); expect(r.totals[0]).toMatchObject({ byPaystack: 0, byHand: 1_000_000 });
    expect(r.rows[0]).toMatchObject({ customer: "Ada Obi", follow_up: "overdue", recorded_name: "owner@test" }); expect(r.rows[0]!.message).toContain("a reminder from Ada Fashion"); expect(Math.round((Date.now() - r.rows[0]!.sent_at.getTime()) / 3600_000)).toBe(5);
    await recordManualRefund(ws, owner, p.id, 400_000); expect(await sums()).toEqual([["NGN", 600_000, 1]]);
    await recordManualRefund(ws, owner, p.id, 1_000_000).catch(() => null); await q(`UPDATE payments SET refunded=amount`); expect(await sums()).toEqual([]);
    expect(await sums(other)).toEqual([]);
  });
  it("ignores reminders before the due date, simulated or unclear messages, late or earlier payments, and test invoices", async () => {
    await chat();
    const early = await invoice({}, day(3)); await remind(ws, early, "manual", day(0)); await arrived(5); await pay(early, 100, 1); expect(await sums()).toEqual([]);
    const id = await invoice(); await remind(ws, id, "manual", day(0));
    await q(`UPDATE outbound_messages SET status='sent', sent_at=$1 WHERE status='queued'`, [ago(5)]); await pay(id, 100, 1); expect(await sums()).toEqual([]); // simulated
    await q(`UPDATE outbound_messages SET simulated=false, status='unclear'`); expect(await sums()).toEqual([]);
    await q(`UPDATE outbound_messages SET status='sent'`); expect(await sums()).toEqual([["NGN", 100, 1]]);
    await q(`UPDATE outbound_messages SET sent_at=$1`, [ago(24 * 7 + 2)]); expect(await sums()).toEqual([]);
    await q(`UPDATE outbound_messages SET sent_at=now()`); expect(await sums()).toEqual([]);
    await q(`UPDATE outbound_messages SET sent_at=$1`, [ago(5)]); await q(`UPDATE invoices SET test=true`); expect(await sums()).toEqual([]);
  });
  it("counts a rescued chat, but not an ordinary quick reply", async () => {
    await chat(); let t = (await q1<{ id: string }>(`SELECT id FROM inbox_threads`))!.id;
    await reply(ws, `user:${owner}`, t, "Yes, we have it"); await arrived(5);
    const id = await invoice(); await pay(id, 500, 2); expect(await sums()).toEqual([]);
    await q(`INSERT INTO inbox_settings(workspace_id, wait_minutes, open_days, opens, closes) VALUES ($1,5,'{1,2,3,4,5,6,7}','00:00','23:59')`, [ws]);
    await chat(); await q(`UPDATE inbox_threads SET waiting_since=$1`, [ago(3)]); expect(await waitingTick()).toBeGreaterThan(0);
    t = (await q1<{ id: string }>(`SELECT id FROM inbox_threads`))!.id; await reply(ws, `user:${owner}`, t, "Sorry for the wait"); await reply(ws, `user:${owner}`, t, "It is ready"); await arrived(1);
    await pay(id, 700); expect((await recovered(ws)).rows).toMatchObject([{ net: "700", follow_up: "late_reply" }]);
  });
  it("marks the one automatic check-in as a follow-up", async () => {
    await q(`INSERT INTO inbox_settings(workspace_id, open_days, opens, closes, follow_up_on) VALUES ($1,'{1,2,3,4,5,6,7}','00:00','23:59',true)`, [ws]);
    await chat(); const t = (await q1<{ id: string }>(`SELECT id FROM inbox_threads`))!.id; await reply(ws, `user:${owner}`, t, "Yes"); await arrived(20);
    await q(`UPDATE inbox_messages SET at=$1 WHERE direction='in'`, [ago(20)]); await q(`UPDATE inbox_threads SET last_inbound_at=$1, status='pending'`, [ago(20)]); await q(`UPDATE contacts SET lifecycle='lead'`);
    await q(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated, at) VALUES ($1,'out','Yes','owner',false,$2)`, [t, ago(19)]);
    const noon = new Date(); if (noon.getUTCHours() === 23 && noon.getUTCMinutes() === 59) noon.setMinutes(58);
    expect(await followUpTick(noon)).toBe(1); expect(await q1(`SELECT follow_up FROM outbound_messages WHERE status='queued'`)).toEqual({ follow_up: "quiet_lead" });
  });
});

describe("Money Finder", () => {
  it("puts late money, quotes and waiting customers in one ranked list, with one action each", async () => {
    const small = await invoice({}, day(-2), 1_000_000), big = await invoice(), old = await invoice({}, day(-90), 2_600_000), quote = await invoice({ kind: "quote" }, null, 9_000_000);
    await q(`UPDATE invoices SET sent_at=now()-interval '4 days' WHERE id=$1`, [quote]);
    await invoice({ test: true }); await invoice({}, day(4)); await setDisputed(ws, "test", await invoice(), true);
    await receiveInbound(ws, "whatsapp", "+2348011111111", "How much?", { simulated: false, name: "Bola" }); await receiveInbound(ws, "whatsapp", "+2348011111112", "Hi", { simulated: true });
    const l = await moneyFinder(ws);
    expect(l.map((x) => x.key.split(":")[0] + ":" + x.key.split(":")[1]).slice(0, 4)).toEqual([`quote:${quote}`, `invoice:${big}`, `invoice:${small}`, `invoice:${old}`]);
    expect(l).toHaveLength(5); expect(l[4]).toMatchObject({ kind: "chat", title: "Bola is waiting for a reply", amount: null, action: { type: "open", label: "Reply" } });
    expect(l[1]).toMatchObject({ title: "Ada Obi has not paid", amount: "₦25,000", detail: "INV-0002, 5 days late.", action: { type: "remind", invoiceId: big } });
    expect(l[0]!.action).toMatchObject({ type: "share", url: expect.stringContaining("https://wa.me/2348012345678?text=") });
    expect(await moneyFinder(other)).toEqual([]);
  });
  it("leaves out what is already handled, offers another way when a reminder could not go, and respects STOP", async () => {
    const id = await invoice(), today = day(0);
    expect((await remind(ws, id, "manual", today)).queued).toBe(false); // no chat window, no consent
    expect((await moneyFinder(ws))[0]).toMatchObject({ detail: expect.stringContaining("could not send"), action: { type: "share" } });
    await receiveInbound(ws, "whatsapp", PHONE, "STOP", { simulated: false });
    expect((await moneyFinder(ws)).find((x) => x.kind === "invoice")!.action).toMatchObject({ type: "open", href: `/money/${id}` });
    await q(`DELETE FROM suppressions`); await q(`DELETE FROM invoice_reminders`); await q(`DELETE FROM inbox_threads`);
    await q(`INSERT INTO payment_promises(workspace_id, invoice_id, quote, promised_on) VALUES ($1,$2,'I will pay Friday',$3)`, [ws, id, day(2)]);
    expect((await moneyFinder(ws))[0]).toMatchObject({ kind: "promise" });
    await q(`UPDATE payment_promises SET status='confirmed'`); expect(await moneyFinder(ws)).toEqual([]);
    await q(`UPDATE payment_promises SET promised_on=$1`, [day(-1)]); expect(await moneyFinder(ws)).toHaveLength(1);
    await hideItem(ws, owner, `invoice:${id}`, 7); expect(await moneyFinder(ws)).toEqual([]);
    await q(`UPDATE finder_hidden SET until=now()`); expect(await moneyFinder(ws)).toHaveLength(1);
    await pay(id, 2_500_000); expect(await moneyFinder(ws)).toEqual([]);
  });
  it("offers to write about an unfinished order only to people who agreed", async () => {
    await recordCart(ws, "test", { event: "abandoned", externalRef: "c1", email: "chi@example.test", value: 18000, currency: "NGN", checkoutUrl: "https://shop.example.test/c1", at: ago(10).toISOString() });
    expect(await moneyFinder(ws)).toEqual([]);
    const c = (await q1<{ contact_id: string }>(`SELECT contact_id FROM carts`))!.contact_id;
    await recordConsent(ws, "test", c, { channel: "email", purpose: "marketing", status: "granted", source: "form", evidence: "Ticked the box" });
    expect(await moneyFinder(ws)).toMatchObject([{ kind: "cart", amount: "₦18,000", action: { type: "share", label: "Write an email" } }]);
  });
});

describe("the briefing acts", () => {
  it("names one best step in the briefing and its notification, and says nothing when there is none", async () => {
    expect((await buildBriefing(ws, "UTC", "daily", day(0))).best).toBeNull();
    await invoice(); await q(`INSERT INTO briefing_settings(workspace_id, daily, weekly, hour) VALUES ($1,true,false,0)`, [ws]);
    await briefingTick();
    expect((await q1<{ message: string }>(`SELECT message FROM notifications WHERE workspace_id=$1 AND kind='briefing'`, [ws]))!.message).toContain("Best next step: Ada Obi has not paid (₦25,000).");
    expect((await buildBriefing(ws, "UTC", "daily", day(0))).best).toMatchObject({ title: "Ada Obi has not paid", amount: "₦25,000" });
  });
  it("gives agents the same list to read, and does not list the Radar's copy of the same money twice", async () => {
    await invoice(); expect((await scan(ws)).created).toBe(1); // the Radar still proposes its mission as before
    const r = await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "commander" }, "money_finder", {});
    expect(r).toMatchObject({ status: "ok", result: { data: [{ kind: "invoice", amountIs: "owed" }] } }); expect(JSON.stringify(r)).not.toContain("80123");
  });
});
