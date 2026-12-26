import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { upsertContact } from "@/domain/customers";
import { receiveInbound } from "@/messaging/inbox";
import { dispatchQueue, saveTemplate, createCampaign } from "@/messaging/core";
import { answerQuote, cancelDoc, createDoc, getDoc, invoiceFromQuote, publicDoc, saveDoc, setDisputed } from "@/payments/invoices";
import { checkPayment, connectAccount, decideReview, disconnectAccount, processEvents, publicReceipt, receiveEvent, recheckPayments, recordManual, recordManualRefund, startPayment, voidManual } from "@/payments/payments";
import { decidePromise, reminderTick, sendDoc } from "@/payments/reminders";
import { addExpense, exportCsv, moneySummary, saveSettings } from "@/payments/records";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED Paystack server. These tests prove our behaviour, not Paystack's.
type T = { id: number; status: string; reference: string; amount: number; currency: string; domain: string; paid_at: string | null };
const txs = new Map<string, T>(), refunds: { transaction: number; amount: number; status: string }[] = [], SECRET = "sk_live_simulated0000000000", TEST = "sk_test_simulated0000000000", SIGN = "whsec_simulated_secret_1";
let server: http.Server, down = false, seq = 1000, inits = 0;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => (raw += d)); req.on("end", () => {
      const url = new URL(req.url!, "http://x"), send = (code: number, data: unknown, ok = code < 400) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ status: ok, message: ok ? "ok" : "error", data })); };
      if (down) return send(503, null);
      const auth = req.headers.authorization, domain = auth === `Bearer ${SECRET}` ? "live" : auth === `Bearer ${TEST}` ? "test" : null;
      if (!domain) return send(401, null);
      if (url.pathname === "/transaction/initialize") { const b = JSON.parse(raw); inits++; txs.set(b.reference, { id: ++seq, status: "abandoned", reference: b.reference, amount: b.amount, currency: b.currency, domain, paid_at: null }); return send(200, { authorization_url: `https://checkout.paystack.test/${b.reference}`, reference: b.reference }); }
      if (url.pathname.startsWith("/transaction/verify/")) { const t = txs.get(decodeURIComponent(url.pathname.slice(20))); return t ? send(200, t) : send(404, null); }
      if (url.pathname === "/refund") return send(200, refunds.filter((r) => String(r.transaction) === url.searchParams.get("transaction")));
      return send(200, []);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.PAYSTACK_API_BASE_OVERRIDE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; resetEnvCache();
});
afterAll(() => { server.close(); delete process.env.PAYSTACK_API_BASE_OVERRIDE; resetEnvCache(); });

let ws: string, owner: string, contact: string, account: string;
beforeEach(async () => {
  down = false; txs.clear(); refunds.length = 0; inits = 0;
  await resetDb();
  owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion");
  contact = (await upsertContact(ws, "test", { name: "Bola Ade", phone: "+2348030000001", email: "bola@example.test" }, "owner")).contact.id;
  account = (await connectAccount(ws, owner, { secretKey: SECRET, signingSecret: SIGN })).id;
});
const content = (o: object = {}) => ({ items: [{ name: "Ankara gown", quantity: 2, unitPrice: 1_250_050 }], ...o });
const sent = async (o: object = {}, doc: object = {}) => { const { id } = await createDoc(ws, "test", { kind: "invoice", contactId: contact, currency: "NGN", content: content(o), ...doc }); await sendDoc(ws, owner, id, false); return (await getDoc(ws, id)).invoice; };
const pay = async (tok: string, change: Partial<T> = {}) => { const ref = (await startPayment(tok, null)).url!.split("/").pop()!; Object.assign(txs.get(ref)!, { status: "success", paid_at: new Date().toISOString() }, change); return ref; };
const pid = async (ref: string) => (await q1<{ id: string }>(`SELECT id FROM payments WHERE reference=$1`, [ref]))!.id;
const st = async (id: string) => { const i = (await getDoc(ws, id)).invoice; return [i.status, Number(i.received)]; };
const hook = (body: object, t = Math.floor(Date.now() / 1000), key = SIGN) => { const raw = JSON.stringify(body); return [raw, { current: `t=${t},v1=whk_old:${"0".repeat(128)},v1=whk_1:${createHmac("sha512", key).update(`${t}.${raw}`).digest("hex")}`, legacy: null }] as const; };

describe("invoices", () => {
  it("adds up in whole kobo and refuses impossible amounts", async () => {
    const i = await sent({ discount: 100, delivery: 50_000, taxRate: 750 });
    expect(Number(i.total)).toBe(2_500_000 + Math.round(2_500_000 * 0.075) + 50_000);
    await expect(createDoc(ws, "t", { kind: "invoice", contactId: contact, currency: "NGN", content: content({ discount: 9e9 }) })).rejects.toThrow(/discount/);
    await expect(createDoc(ws, "t", { kind: "invoice", contactId: contact, currency: "NGN", content: { items: [{ name: "x", quantity: 1, unitPrice: 10.5 }] } })).rejects.toThrow();
  });
  it("locks what was sent; a correction is a new version the customer sees only once it is sent", async () => {
    const i = await sent();
    await saveDoc(ws, "test", i.id, content({ delivery: 1000 }));
    expect(Number((await publicDoc(i.public_token))!.total)).toBe(2_500_100);
    await expect(q(`UPDATE invoice_versions SET total=1 WHERE invoice_id=$1 AND version=1`, [i.id])).rejects.toThrow(/cannot be changed/);
    await sendDoc(ws, owner, i.id, false);
    expect(Number((await publicDoc(i.public_token))!.total)).toBe(2_501_100);
    expect((await getDoc(ws, i.id)).versions).toHaveLength(2);
  });
  it("turns an accepted quote into one invoice", async () => {
    const { id } = await createDoc(ws, "t", { kind: "quote", contactId: contact, currency: "NGN", content: content() });
    await expect(invoiceFromQuote(ws, "t", id)).rejects.toThrow(/not accepted/);
    await sendDoc(ws, owner, id, false);
    const tok = (await getDoc(ws, id)).invoice.public_token;
    await answerQuote(tok, true); await expect(answerQuote(tok, false)).rejects.toThrow(/already/);
    const a = await invoiceFromQuote(ws, "t", id), b = await invoiceFromQuote(ws, "t", id);
    expect(a.id).toBe(b.id); expect((await getDoc(ws, a.id)).invoice).toMatchObject({ kind: "invoice", status: "draft", total: "2500100" });
    await expect(startPayment(tok, null)).rejects.toThrow(/not found/);
  });
  it("keeps brands apart", async () => {
    const i = await sent(), other = await seedWorkspace(owner, "Other");
    await expect(getDoc(other, i.id)).rejects.toThrow(/not found/); await expect(cancelDoc(other, "t", i.id)).rejects.toThrow(/not found/);
    await expect(createDoc(other, "t", { kind: "invoice", contactId: contact, currency: "NGN", content: content() })).rejects.toThrow(/not found/);
    await expect(recordManual(other, { id: owner, name: "x" }, { invoiceId: i.id, source: "cash", amount: 1, paidAt: new Date().toISOString(), key: randomUUID() })).rejects.toThrow(/not found/);
  });
});

describe("paying through Paystack", () => {
  it("asks for the deposit, then only the balance, and records one order", async () => {
    const i = await sent({ deposit: 1_000_000 }), r1 = await pay(i.public_token);
    expect(txs.get(r1)!.amount).toBe(1_000_000);
    expect(await st(i.id)).toEqual(["sent", 0]);
    expect(await checkPayment(await pid(r1))).toBe("confirmed");
    expect(await st(i.id)).toEqual(["part_paid", 1_000_000]);
    const r2 = await pay(i.public_token); expect(txs.get(r2)!.amount).toBe(1_500_100);
    await Promise.all([checkPayment(await pid(r2)), checkPayment(await pid(r2)), checkPayment(await pid(r2))]);
    expect(await st(i.id)).toEqual(["paid", 2_500_100]);
    await recheckPayments();
    expect(await q(`SELECT total::float total, status, contact_id FROM commerce_orders WHERE workspace_id=$1`, [ws])).toEqual([{ total: 25001, status: "paid", contact_id: contact }]);
    await expect(startPayment(i.public_token, null)).rejects.toThrow(/already paid/);
  });
  it("asks for the next agreed part, or for the whole rest when the customer wants that", async () => {
    const d = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10), i = await sent({ plan: [{ on: d(5), amount: 1_000_000 }, { on: d(35), amount: 1_500_100 }] }), r1 = await pay(i.public_token); expect(txs.get(r1)!.amount).toBe(1_000_000);
    expect(await checkPayment(await pid(r1))).toBe("confirmed"); expect(await st(i.id)).toEqual(["part_paid", 1_000_000]);
    const j = await sent({ plan: [{ on: d(5), amount: 1_000_000 }, { on: d(35), amount: 1_500_100 }] }), ref = (await startPayment(j.public_token, null, null, true)).url!.split("/").pop()!; expect(txs.get(ref)!.amount).toBe(2_500_100);
    Object.assign(txs.get(ref)!, { status: "success", paid_at: new Date().toISOString() }); await checkPayment(await pid(ref)); expect(await st(j.id)).toEqual(["paid", 2_500_100]);
  });
  it("sends a wrong amount, currency, mode or a second payment to review and never counts it", async () => {
    for (const [change, why] of [[{ amount: 100 }, /Paid ₦1/], [{ currency: "USD" }, /USD/], [{ domain: "test" }, /test payment/i]] as const) {
      const i = await sent(), ref = await pay(i.public_token, change);
      expect(await checkPayment(await pid(ref))).toBe("review"); expect(await st(i.id)).toEqual(["sent", 0]);
      expect((await q1<{ reason: string }>(`SELECT reason FROM payments WHERE reference=$1`, [ref]))!.reason).toMatch(why);
    }
    const i = await sent(), first = await pay(i.public_token, { status: "abandoned" });
    await recordManual(ws, { id: owner, name: "Ada" }, { invoiceId: i.id, source: "cash", amount: 2_500_100, paidAt: new Date().toISOString(), key: randomUUID() });
    txs.get(first)!.status = "success";
    expect(await checkPayment(await pid(first))).toBe("review"); expect(await st(i.id)).toEqual(["paid", 2_500_100]);
    await decideReview(ws, owner, { id: await pid(first), decision: "set_aside", note: "Refunded in Paystack" });
    expect(await checkPayment(await pid(first))).toBe("set_aside");
  });
  it("treats an unclear answer as unknown, not as failed, and finds the payment later without a message", async () => {
    const i = await sent(), ref = await pay(i.public_token);
    down = true; await expect(checkPayment(await pid(ref))).rejects.toThrow(/clearly/); expect(await st(i.id)).toEqual(["sent", 0]);
    down = false; await q(`UPDATE payments SET checked_at=now() - interval '3 minutes'`);
    await recheckPayments(); expect(await st(i.id)).toEqual(["paid", 2_500_100]);
  });
  it("does not open a second payment page for the same amount", async () => {
    const i = await sent(); await startPayment(i.public_token, null); await startPayment(i.public_token, null); expect(inits).toBe(1);
  });
  it("accepts only signed, recent messages, saves each once, and believes Paystack's API rather than the message", async () => {
    const i = await sent(), ref = await pay(i.public_token, { status: "abandoned" }), body = { event: "charge.success", data: { reference: ref, amount: 2_500_100, status: "success" } };
    const now = Math.floor(Date.now() / 1000);
    for (const [raw, h] of [hook(body, now - 400), hook(body, now + 400), hook(body, now, "whsec_wrong_secret_99")]) await expect(receiveEvent(account, raw, h)).rejects.toThrow(/signature/);
    await expect(receiveEvent(account, JSON.stringify(body), { current: null, legacy: null })).rejects.toThrow(/signature/);
    const [raw, h] = hook(body); await receiveEvent(account, raw, h); await receiveEvent(account, raw, h);
    expect(await q(`SELECT id FROM payment_events`)).toHaveLength(1);
    await processEvents(); expect(await st(i.id)).toEqual(["sent", 0]); // the message said success; Paystack's API did not
    txs.get(ref)!.status = "success";
    const raw2 = JSON.stringify({ ...body, again: 1 }); await receiveEvent(account, raw2, { current: null, legacy: createHmac("sha512", SECRET).update(raw2).digest("hex") });
    await processEvents(); expect(await st(i.id)).toEqual(["paid", 2_500_100]);
  });
  it("one brand's message cannot touch another brand's payment", async () => {
    const i = await sent(), ref = await pay(i.public_token), other = await seedWorkspace(owner, "Other");
    const b = await connectAccount(other, owner, { secretKey: SECRET, signingSecret: "whsec_other_brand_secret" }); txs.get(ref)!.status = "abandoned";
    const [raw, h] = hook({ event: "charge.success", data: { reference: ref } }, undefined, "whsec_other_brand_secret");
    await receiveEvent(b.id, raw, h); await processEvents(); expect(await st(i.id)).toEqual(["sent", 0]);
  });
  it("shows a refund made in Paystack, on the invoice, the receipt and the order", async () => {
    const i = await sent(), ref = await pay(i.public_token); await checkPayment(await pid(ref));
    const tok = (await q1<{ receipt_token: string }>(`SELECT receipt_token FROM payments WHERE reference=$1`, [ref]))!.receipt_token;
    refunds.push({ transaction: txs.get(ref)!.id, amount: 2_500_100, status: "pending" }); await checkPayment(await pid(ref)); expect((await st(i.id))[0]).toBe("paid");
    refunds[0]!.status = "processed";
    const [raw, h] = hook({ event: "refund.processed", data: { transaction_reference: ref } }); await receiveEvent(account, raw, h); await processEvents();
    expect((await st(i.id))[0]).toBe("refunded"); expect(await publicReceipt(tok)).toMatchObject({ refunded: "2500100" });
    expect(await q1(`SELECT status FROM commerce_orders`)).toEqual({ status: "refunded" });
  });
  it("keeps test payments out of real figures, and refuses another account's key", async () => {
    await connectAccount(ws, owner, { secretKey: TEST });
    const i = await sent({}, { test: true }), ref = await pay(i.public_token); expect(await checkPayment(await pid(ref))).toBe("confirmed");
    expect(await q(`SELECT 1 FROM commerce_orders`)).toHaveLength(0); expect(await moneySummary(ws)).toEqual({ debt: [], moved: [] }); expect(await exportCsv(ws, "payments")).not.toContain(ref);
    const saved = txs.get(ref)!; txs.delete(ref); await expect(connectAccount(ws, owner, { secretKey: TEST })).rejects.toThrow(/different Paystack account/); txs.set(ref, saved);
    await disconnectAccount(ws, owner, "test"); expect(await st(i.id)).toEqual(["paid", 2_500_100]);
    expect(JSON.stringify(await q(`SELECT * FROM payment_accounts`))).not.toMatch(/sk_live|whsec/);
  });
});

describe("payments recorded by a person", () => {
  it("counts a double tap once, names the person, and can be withdrawn or refunded", async () => {
    const i = await sent(), key = randomUUID(), b = { invoiceId: i.id, source: "transfer", amount: 1_000_000, paidAt: new Date().toISOString(), key }, me = { id: owner, name: "Ada" };
    const a = await recordManual(ws, me, b); await recordManual(ws, me, b); expect(await st(i.id)).toEqual(["part_paid", 1_000_000]);
    await expect(recordManual(ws, me, { ...b, amount: 9_000_000, key: randomUUID() })).rejects.toThrow(/still owed/);
    await voidManual(ws, owner, a.id, "Alert was fake"); expect(await st(i.id)).toEqual(["sent", 0]);
    const p = await recordManual(ws, me, { ...b, amount: 2_500_100, key: randomUUID() }); await recordManualRefund(ws, owner, p.id, 2_500_100); expect((await st(i.id))[0]).toBe("refunded");
  });
});

describe("reminders and promises", () => {
  const at = (iso: string) => new Date(`${iso}T10:00:00+01:00`), msgs = () => q<{ status: string; reason: string | null; body: string }>(`SELECT status, reason, body FROM outbound_messages WHERE invoice_kind='reminder' ORDER BY queued_at`);
  const setup = async () => { await q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','Ada')`, [ws]); await receiveInbound(ws, "whatsapp", "+2348030000001", "Hello", { simulated: true }); await saveSettings(ws, owner, { remindersOn: true, receiptsOn: false, reminderDays: [-1, 0, 3], payDetails: null }); };
  const due = async (d: string) => { const i = await sent({ dueOn: d }); await q(`UPDATE invoices SET sent_at='2026-01-01' WHERE id=$1`, [i.id]); return i; };
  it("reminds on the chosen days, once a day, and never after payment, dispute, cancel or STOP", async () => {
    await setup(); const i = await due("2026-03-10");
    for (const d of ["2026-03-08", "2026-03-09", "2026-03-09", "2026-03-10", "2026-03-11"]) await reminderTick(at(d));
    expect(await msgs()).toHaveLength(2); expect((await msgs())[0]!.body).toContain("tomorrow");
    await setDisputed(ws, "t", i.id, true); await reminderTick(at("2026-03-13")); expect(await msgs()).toHaveLength(2); await setDisputed(ws, "t", i.id, false);
    await recordManual(ws, { id: owner, name: "Ada" }, { invoiceId: i.id, source: "cash", amount: 2_500_100, paidAt: new Date().toISOString(), key: randomUUID() });
    await reminderTick(at("2026-03-13")); expect((await msgs()).map((m) => m.status)).toEqual(["skipped", "skipped"]);
  });
  it("checks Paystack first, and stays quiet when Paystack does not answer", async () => {
    await setup(); const i = await due("2026-03-10"), ref = await pay(i.public_token);
    down = true; expect(await reminderTick(at("2026-03-10"))).toBe(0); expect(await st(i.id)).toEqual(["sent", 0]);
    down = false; await q(`UPDATE payments SET checked_at=NULL WHERE reference=$1`, [ref]); expect(await reminderTick(at("2026-03-10"))).toBe(0); expect((await st(i.id))[0]).toBe("paid");
  });
  it("stops a queued reminder at the moment of sending", async () => {
    await setup(); const i = await due("2026-03-10"); await reminderTick(at("2026-03-10")); await q(`UPDATE outbound_messages SET not_before=now()`);
    await receiveInbound(ws, "whatsapp", "+2348030000001", "STOP", { simulated: true });
    await dispatchQueue(); expect(await msgs()).toMatchObject([{ status: "blocked", reason: expect.stringMatching(/asked not/) }]);
    await q(`DELETE FROM invoice_reminders`); await reminderTick(at("2026-03-10")); expect(await q1(`SELECT status, reason FROM invoice_reminders WHERE invoice_id=$1`, [i.id])).toMatchObject({ status: "not_sent", reason: expect.stringMatching(/STOP/) });
  });
  it("a promise changes nothing until a person confirms the date", async () => {
    await setup(); const i = await due("2026-03-10");
    await receiveInbound(ws, "whatsapp", "+2348030000001", "Sorry, I will pay tomorrow", { simulated: true });
    const p = (await q1<{ id: string }>(`SELECT id FROM payment_promises WHERE status='suggested'`))!;
    await reminderTick(at("2026-03-09")); expect(await msgs()).toHaveLength(1);
    await decidePromise(ws, owner, p.id, { confirm: true, date: "2026-03-12" });
    for (const d of ["2026-03-10", "2026-03-11"]) await reminderTick(at(d)); expect(await msgs()).toHaveLength(1);
    await reminderTick(at("2026-03-12")); expect(await msgs()).toHaveLength(2); expect((await st(i.id))[0]).toBe("sent");
  });
  it("a template with invoice words cannot be sent to an audience", async () => {
    const t = await saveTemplate(ws, "t", { channel: "whatsapp", name: "invoice_reminder", category: "utility", body: "Hi {{first_name}}, {{amount}} is due. Pay: {{link}} Thanks." });
    await expect(createCampaign(ws, "t", { channel: "whatsapp", name: "x", templateId: t.id })).rejects.toThrow(/for invoices/);
  });
});

it("sums who owes what and what came in and went out, and exports safely", async () => {
  const i = await sent({ dueOn: "2026-01-05" }); await upsertContact(ws, "t", { phone: "+2348030000001", name: '=HYPERLINK("x")' }, "owner");
  await recordManual(ws, { id: owner, name: "Ada" }, { invoiceId: i.id, source: "cash", amount: 500_100, paidAt: new Date().toISOString(), key: randomUUID() });
  await addExpense(ws, owner, { spentOn: new Date().toISOString().slice(0, 10), amount: 100_000, currency: "NGN", category: "Delivery" });
  const s = await moneySummary(ws); expect(s.debt).toMatchObject([{ total: "2000000", older: expect.any(String), n: 1 }]); expect(s.moved).toEqual([{ currency: "NGN", money_in: "500100", money_out: "100000" }]);
  const csv = await exportCsv(ws, "invoices"); expect(csv).toContain(`"'=HYPERLINK(""x"")"`); expect(csv).toContain("20000.00"); expect(await exportCsv(ws, "expenses")).toContain("1000.00");
});
