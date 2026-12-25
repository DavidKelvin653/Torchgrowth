import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { createAccount, makeSignupLink } from "@/domain/signup";
import { exportEntries } from "@/domain/export-all";
import { assertFeature, assertRoom } from "@/domain/plan-limits";
import { planReport } from "@/domain/plan-report";
import { archivePlan, assertPlan, attachCard, cancelPlan, choosePlan, consentText, giveDays, makePromo, movePlan, payNext, planOf, plansTick, saveBilling, savePlan, setComp, setDiscount, stopAutopay, stopPromo, usePromo } from "@/domain/plans";
import { trackProduct } from "@/orders/stock";
import { limits } from "@/domain/hosting";
import { checkPayment, connectAccount, processEvents, receiveEvent, recheckPayments, recordManual, startPayment } from "@/payments/payments";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED Paystack server. These tests prove our behaviour, not Paystack's. No real payment is possible here.
type T = { id: number; status: string; reference: string; amount: number; currency: string; domain: string; paid_at: string | null; authorization?: object; customer?: object };
const txs = new Map<string, T>(), refunds: { transaction: number; amount: number; status: string }[] = [], KEY = "sk_live_simulated0000000000", CARD = { authorization_code: "AUTH_sim1", channel: "card", reusable: true, last4: "4081", exp_month: "12", exp_year: "2099", brand: "visa" };
type Mode = "ok" | "declined" | "refused" | "charged but no answer" | "never arrived" | "slow";
let server: http.Server, seq = 1, charges: { authorization_code: string; email: string; amount: number; reference: string }[] = [], mode: Mode = "ok", card: object = CARD;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => (raw += d)); req.on("end", () => {
      const url = new URL(req.url!, "http://x"), send = (code: number, data: unknown, ok = code < 400) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ status: ok, message: ok ? "ok" : "error", data })); };
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, null);
      const b = raw ? JSON.parse(raw) : {}, add = (status: string) => txs.set(b.reference, { id: ++seq, status, reference: b.reference, amount: b.amount, currency: b.currency, domain: "live", paid_at: status === "success" ? new Date().toISOString() : null, authorization: card, customer: { email: b.email } });
      if (url.pathname === "/transaction/initialize") { add("abandoned"); return send(200, { authorization_url: `https://checkout.paystack.test/${b.reference}` }); }
      if (url.pathname === "/transaction/charge_authorization") {
        charges.push(b); if (txs.has(b.reference)) return send(400, null); if (mode === "never arrived") return req.socket.destroy(); if (mode === "refused") return send(400, null);
        add(mode === "declined" ? "failed" : mode === "slow" ? "pending" : "success"); if (mode === "charged but no answer") return req.socket.destroy(); return send(200, { status: "success" }); // the body is never believed
      }
      if (url.pathname.startsWith("/transaction/verify/")) { const t = txs.get(decodeURIComponent(url.pathname.slice(20))); return t ? send(200, t) : send(404, null); }
      if (url.pathname === "/refund") return send(200, refunds.filter((r) => String(r.transaction) === url.searchParams.get("transaction")));
      return send(200, []);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); process.env.PAYSTACK_API_BASE_OVERRIDE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); delete process.env.PAYSTACK_API_BASE_OVERRIDE; delete process.env.ALLOW_LIVE_CHARGES; resetEnvCache(); });

let owner: string, home: string, w: string, u: string, account: string, starter: string, pro: string;
const days = (d: Date) => Math.round((+d - Date.now()) / 864e5), P = async () => (await planOf(w))!;
const settings = (over: object = {}) => saveBilling(owner, { workspaceId: home, on: true, planId: starter, trialDays: 0, graceDays: 7, autopay: true, ...over });
const shift = async (n: number) => { await q(`UPDATE subscriptions SET free_until=free_until - make_interval(days => $1), told_for=told_for - make_interval(days => $1), told_at=told_at - make_interval(days => $1)`, [n]); await q(`UPDATE subscription_periods SET starts_at=starts_at - make_interval(days => $1), ends_at=ends_at - make_interval(days => $1), follows=follows - make_interval(days => $1)`, [n]); await q(`UPDATE payments SET created_at=created_at - make_interval(days => $1), paid_at=paid_at - make_interval(days => $1), checked_at=checked_at - make_interval(days => $1)`, [n]); };
const invoices = () => q<{ id: string; status: string; total: string }>(`SELECT id, status, total FROM invoices WHERE workspace_id=$1 ORDER BY created_at`, [home]);
const autos = () => q<{ id: string; status: string; reference: string }>(`SELECT id, status, reference FROM payments WHERE auto ORDER BY created_at`);
const byHand = async (amount?: number) => { const i = (await invoices()).find((x) => ["sent", "part_paid"].includes(x.status))!; await recordManual(home, { id: owner, name: "Owner" }, { invoiceId: i.id, amount: amount ?? Number(i.total), source: "transfer", paidAt: new Date().toISOString(), key: randomUUID() }); };
const finish = async (url: string) => { const ref = url.split("/").pop()!; Object.assign(txs.get(ref)!, { status: "success", paid_at: new Date().toISOString() }); return checkPayment((await q1<{ id: string }>(`SELECT id FROM payments WHERE reference=$1`, [ref]))!.id); };
/** Agrees, pays the first month by card, and moves to the day of the charge: told 4 days ago, half a day left. */
const agreed = async () => { const p = await P(); await finish((await payNext(w, u, consentText(p))).url!); await attachCard(w); };
const chargeDay = async () => { const d = days((await P()).until); await shift(d - 4); await plansTick(); await shift(4); await q(`UPDATE subscription_periods SET ends_at=ends_at + interval '12 hours' WHERE ends_at IS NOT NULL`); await q(`UPDATE subscriptions SET told_for=(SELECT max(ends_at) FROM subscription_periods)`); };
beforeEach(async () => {
  process.env.ALLOW_LIVE_CHARGES = "true"; resetEnvCache(); txs.clear(); refunds.length = 0; charges = []; mode = "ok"; card = CARD;
  await resetDb(); owner = await seedOwner(); home = await seedWorkspace(owner, "Torch home", "Africa/Lagos"); account = (await connectAccount(home, owner, { secretKey: KEY })).id;
  starter = (await savePlan(owner, { name: "Starter", priceMonth: 500_000, priceYear: 5_000_000, currency: "NGN", limits: { people: 2, items: 2, invoices: 1, sites: 1, storageMb: 50 } })).id;
  pro = (await savePlan(owner, { name: "Pro", priceMonth: 1_200_000, priceYear: 12_000_000, currency: "NGN", features: ["bulk", "social", "domain"] })).id; await settings();
  const token = (await makeSignupLink(owner, { accounts: 5, days: 14, note: null })).url.split("/").pop()!;
  ({ workspaceId: w, userId: u } = await createAccount({ token, business: "Kemi Styles", kind: "shop", email: "kemi@shop.test", password: "blue lace garden", timezone: "Africa/Lagos" }));
});

describe("several plans, by the month or the year", () => {
  it("charges the chosen price, gives a year for a year, and starts a change when the paid time ends", async () => {
    await choosePlan(w, u, { planId: starter, every: "year" }); await payNext(w, u); expect((await invoices())[0]!.total).toBe("5000000"); await byHand(); const p = await P(); expect(days(p.until)).toBeGreaterThanOrEqual(364); expect(p.now.name).toBe("Starter");
    await choosePlan(w, u, { planId: pro, every: "month" }); expect(await P()).toMatchObject({ name: "Pro", next: 1_200_000, now: { name: "Starter" } }); await expect(payNext(w, u)).rejects.toThrow(/paid ahead/); await shift(330); await payNext(w, u); await byHand(); expect((await P()).now.name).toBe("Starter"); // still the paid year
    await shift(40); expect((await P()).now.name).toBe("Pro");
  });
  it("replaces an unpaid invoice when the choice changes, and refuses when part of it is paid", async () => {
    await payNext(w, u); await choosePlan(w, u, { planId: pro, every: "month" }); expect((await invoices()).map((i) => [i.status, i.total])).toEqual([["cancelled", "500000"], ["sent", "1200000"]]);
    await byHand(100_000); await expect(choosePlan(w, u, { planId: starter, every: "month" })).rejects.toThrow(/Part of this invoice/);
  });
  it("keeps an old price until another choice, and keeps a removed plan for those who have it", async () => {
    await P(); await savePlan(owner, { id: starter, name: "Starter", priceMonth: 900_000, priceYear: null, currency: "NGN" }); expect((await P()).price).toBe(500_000);
    await expect(archivePlan(owner, starter)).rejects.toThrow(/start on this plan/); await settings({ planId: pro }); await archivePlan(owner, starter); expect((await P()).name).toBe("Starter"); await expect(choosePlan(w, u, { planId: starter, every: "year" })).rejects.toThrow(/not offered/); await payNext(w, u); expect((await invoices())[0]!.total).toBe("500000");
  });
  it("limits only new things, never what is there, and nothing for brands without a plan or while billing is off", async () => {
    const add = (name: string, ws = w) => trackProduct(ws, "t", { name, price: 1000, currency: "NGN", options: [{ name: "", quantity: 1, price: null, cost: null, lowAt: null }] }).catch((e: Error) => { throw e; });
    await q(`INSERT INTO products(workspace_id, name, kind) VALUES ($1,'a','other'),($1,'b','other'),($1,'c','other')`, [w]); await expect(add("d")).rejects.toThrow(/room for 2 things/); expect(await q(`SELECT 1 FROM products WHERE workspace_id=$1`, [w])).toHaveLength(3);
    await expect(assertFeature(w, "bulk")).rejects.toThrow(/not part of the Starter plan/); await assertRoom(w, "people"); await expect(assertRoom(w, "people", 2)).rejects.toThrow(/2 people/); expect(await limits(w)).toMatchObject({ sites: 1, storageMb: 50 });
    await assertFeature(home, "bulk"); await assertRoom(home, "items", 999); await movePlan(owner, w, { planId: pro, every: "month" }); await assertFeature(w, "bulk"); await assertRoom(w, "items", 999);
    await settings({ on: false }); await movePlan(owner, w, { planId: starter, every: "month" }).catch(() => undefined); await assertRoom(w, "items", 999);
  });
});

describe("discounts, trials, extra days and free of charge", () => {
  it("counts a code once for each business, and gives a cancelled invoice's turn back", async () => {
    await makePromo(owner, { code: "lagos20", percent: 20, payments: 2, maxUses: 1 }); await payNext(w, u); expect(await usePromo(w, u, " Lagos20 ")).toEqual({ percent: 20 });
    expect((await invoices()).map((i) => i.total)).toEqual(["500000", "400000"]); expect((await P()).discount).toEqual({ percent: 20, left: 1 }); await expect(usePromo(w, u, "LAGOS20")).rejects.toThrow(/does not work|already/);
    await cancelPlan(w, u); expect((await P()).discount!.left).toBe(2); for (let n = 0; n < 3; n++) { await payNext(w, u); await byHand(); await shift(31); } expect((await invoices()).filter((i) => i.status === "paid").map((i) => i.total)).toEqual(["400000", "400000", "500000"]);
  });
  it("refuses codes that are stopped, over, used up or for something else", async () => {
    const code = async (o: object) => { const c = `C${randomUUID().slice(0, 6).toUpperCase()}`; return { id: (await makePromo(owner, { code: c, percent: 10, payments: 1, ...o })).id, c }; };
    await expect(usePromo(w, u, "NOTHING1")).rejects.toThrow(/does not work/); await expect(usePromo(w, u, (await code({ expiresAt: "2020-01-01T00:00:00Z" })).c)).rejects.toThrow(/does not work/); await expect(usePromo(w, u, (await code({ every: "year" })).c)).rejects.toThrow(/by the year/); await expect(usePromo(w, u, (await code({ planId: pro })).c)).rejects.toThrow(/another plan/);
    const s = await code({}); await stopPromo(owner, s.id); await expect(usePromo(w, u, s.c)).rejects.toThrow(/does not work/); await expect(makePromo(owner, { code: "FREE100", percent: 100, payments: 1 })).rejects.toThrow();
    await setDiscount(owner, w, { percent: 50, payments: 1 }); expect((await P()).next).toBe(250_000); await expect(usePromo(w, u, (await code({})).c)).rejects.toThrow(/already have a discount/);
  });
  it("uses the free and extra days the owner chose", async () => {
    await P(); await settings({ graceDays: 0 }); await shift(1); expect((await P()).state).toBe("ended"); await settings({ graceDays: 30 }); expect((await P()).state).toBe("due"); await giveDays(owner, w, 10); expect(await P()).toMatchObject({ state: "free" });
  });
  it("sends no invoice to a business that is free of charge, and warns with free days when that ends", async () => {
    await payNext(w, u); await setComp(owner, w, true); expect(await P()).toMatchObject({ state: "comp", payUrl: null }); expect((await invoices())[0]!.status).toBe("cancelled"); await shift(90); await plansTick(); expect((await P()).state).toBe("comp"); expect(await invoices()).toHaveLength(1);
    await assertPlan(w, "/api/orders", "POST", async () => "create"); await expect(payNext(w, u)).rejects.toThrow(/nothing to pay/); await setComp(owner, w, false); const p = await P(); expect(p.state).toBe("free"); expect(days(p.until)).toBe(7);
  });
});

describe("automatic payments", () => {
  it("is off without every switch and without the person's own agreement to the exact words", async () => {
    const p = await P(), text = consentText(p); expect(text).toContain("₦5,000"); await expect(payNext(w, u, "I agree")).rejects.toThrow(/changed/); await expect(payNext(w, u, text.replace("5,000", "1"))).rejects.toThrow(/changed/);
    await settings({ autopay: false }); await expect(payNext(w, u, text)).rejects.toThrow(/not available/); await settings(); process.env.ALLOW_LIVE_CHARGES = "false"; resetEnvCache(); await expect(payNext(w, u, text)).rejects.toThrow(/not available/);
    expect(await q(`SELECT 1 FROM autopay_consents`)).toHaveLength(0); await payNext(w, u); await byHand(); await chargeDay(); process.env.ALLOW_LIVE_CHARGES = "true"; resetEnvCache(); await plansTick(); expect(charges).toHaveLength(0);
  });
  it("saves the card only from the payment that person made after agreeing, encrypted, and never in an export", async () => {
    const first = (await payNext(w, u)).url!, other = (await startPayment(first.split("/").pop()!, null)).url!; const mine = (await payNext(w, u, consentText(await P()))).url!; expect(mine).not.toBe(other);
    await finish(other); await attachCard(w); expect((await P()).card).toMatchObject({ waiting: true }); // somebody else's card
    await q(`UPDATE payments SET status='confirmed' WHERE reference=$1`, [mine.split("/").pop()]); txs.get(mine.split("/").pop()!)!.status = "success"; await attachCard(w); expect((await P()).card).toMatchObject({ last4: "4081", waiting: false });
    const k = (await q1<{ card_ciphertext: string; wording: string }>(`SELECT * FROM autopay_consents`))!; expect(k.card_ciphertext).not.toContain("AUTH_"); expect(k.wording).toContain("₦5,000"); const all: string[] = []; for await (const e of exportEntries(w, u)) for await (const x of e.data) all.push(String(x)); expect(all.join("")).toContain("₦5,000"); expect(all.join("")).not.toContain(k.card_ciphertext); expect(all.join("")).not.toContain("AUTH_");
  });
  it("does not start for a way of paying that cannot be charged again", async () => { card = { ...CARD, channel: "bank_transfer", reusable: false }; await agreed(); expect((await P()).card).toBeNull(); expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND message LIKE '%cannot be charged automatically%'`, [w])).toHaveLength(1); });
  it("tells first, charges once a day before the end, and adds one month", async () => {
    await agreed(); const until = (await P()).until; await shift(days(until) - 4); await plansTick(); expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND message LIKE '₦5,000 will be taken from your card ending 4081%'`, [w])).toHaveLength(1); await plansTick(); expect(charges).toHaveLength(0);
    await shift(4); await q(`UPDATE subscription_periods SET ends_at=ends_at + interval '12 hours' WHERE ends_at IS NOT NULL`); await q(`UPDATE subscriptions SET told_for=(SELECT max(ends_at) FROM subscription_periods)`);
    await Promise.all([plansTick(), plansTick(), plansTick()]); await plansTick(); expect(charges).toHaveLength(1); expect(charges[0]).toMatchObject({ authorization_code: "AUTH_sim1", email: "kemi@shop.test", amount: 500_000 }); expect(days((await P()).until)).toBeGreaterThanOrEqual(28); expect(days((await P()).until)).toBeLessThanOrEqual(32); expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND message LIKE '₦5,000 was taken%'`, [w])).toHaveLength(1);
  });
  it("never sends an unclear charge again, and refuses a second payment until it is clear", async () => {
    await agreed(); await chargeDay(); mode = "slow"; for (let n = 0; n < 4; n++) await plansTick(); expect(charges).toHaveLength(1); const p = await P(); expect(p.state).toBe("active");
    await expect(startPayment(p.payUrl!.split("/").pop()!, null)).rejects.toThrow(/being checked/); await expect(cancelPlan(w, u)).rejects.toThrow(/being checked/); await expect(choosePlan(w, u, { planId: pro, every: "month" })).rejects.toThrow(/being checked/);
    Object.assign(txs.get(charges[0]!.reference)!, { status: "success", paid_at: new Date().toISOString() }); await q(`UPDATE payments SET checked_at=now() - interval '1 hour' WHERE auto`); await recheckPayments(); mode = "ok"; await plansTick(); expect(charges).toHaveLength(1); expect((await autos())[0]!.status).toBe("confirmed"); expect((await P()).payUrl).toBeNull();
  });
  it("finds a charge that worked although the answer was lost, and one that never arrived", async () => {
    await agreed(); await chargeDay(); mode = "charged but no answer"; await plansTick(); await plansTick(); expect(charges).toHaveLength(1); expect((await autos())[0]!.status).toBe("confirmed");
    await chargeDay(); mode = "never arrived"; await plansTick(); await plansTick(); expect(charges).toHaveLength(2); expect((await autos())[1]!.status).toBe("pending"); await q(`UPDATE payments SET created_at=now() - interval '2 hours', checked_at=now() - interval '1 hour' WHERE id=$1`, [(await autos())[1]!.id]); await recheckPayments(); expect((await autos())[1]!.status).toBe("failed");
  });
  it("tries a refused card three times on different days, says so, then stops and erases it", async () => {
    await agreed(); await chargeDay(); for (const m of ["declined", "refused", "declined"] as const) { mode = m; await plansTick(); await plansTick(); await q(`UPDATE payments SET created_at=created_at - interval '25 hours' WHERE auto`); } await plansTick();
    expect(charges).toHaveLength(3); expect(new Set(charges.map((c) => c.reference)).size).toBe(3); expect((await P()).card).toBeNull(); expect(await q1(`SELECT card_ciphertext c, end_reason r FROM autopay_consents`)).toEqual({ c: null, r: "The card was refused three times" }); expect((await P()).payUrl).toBeTruthy(); expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND message LIKE '%bank refused it%'`, [w])).toHaveLength(3);
  });
  it.each([["the person stops it", () => stopAutopay(w, u)], ["the plan is stopped", () => cancelPlan(w, u)], ["another plan is chosen", () => choosePlan(w, u, { planId: pro, every: "month" })], ["it becomes free of charge", () => setComp(owner, w, true)], ["billing is off", () => settings({ on: false })], ["automatic payments are off", () => settings({ autopay: false })], ["the server is locked", async () => { process.env.ALLOW_LIVE_CHARGES = "false"; resetEnvCache(); }], ["the emergency stop is on", () => q(`INSERT INTO system_settings(key, value) VALUES ('global_stop','{"stopped":true}') ON CONFLICT (key) DO UPDATE SET value='{"stopped":true}'`)], ["the card has expired", () => q(`UPDATE autopay_consents SET card_ends='2020-01-31'`)], ["the invoice is more than was agreed", () => q(`UPDATE autopay_consents SET max_amount=400000`)], ["it was already paid by hand", () => byHand()]])("does not charge when %s", async (_n, change) => {
    const warned: string[] = [], old = console.error; console.error = (x: unknown) => { warned.push(String(x)); };
    try { await agreed(); await chargeDay(); await change(); await plansTick(); await plansTick(); } finally { console.error = old; }
    expect(charges).toHaveLength(0); expect(warned.filter((x) => x.includes("plan check failed"))).toEqual([]); // it decided not to, rather than breaking
  });
});

describe("one payment gives one month", () => {
  const send = (body: object) => { const raw = JSON.stringify(body); return receiveEvent(account, raw, { current: null, legacy: createHmac("sha512", KEY).update(raw).digest("hex") }); };
  it("however often and in whatever order Paystack's messages and our own checks arrive", async () => {
    const url = (await startPayment((await payNext(w, u)).url!.split("/").pop()!, null)).url!, ref = url.split("/").pop()!, id = (await q1<{ id: string }>(`SELECT id FROM payments WHERE reference=$1`, [ref]))!.id; Object.assign(txs.get(ref)!, { status: "success", paid_at: new Date().toISOString() });
    const e = (n: number) => ({ event: "charge.success", data: { id: n, reference: ref } }); await Promise.all([send(e(1)), send(e(1)), send(e(2)), send(e(3))]); await Promise.all([processEvents(), processEvents(), checkPayment(id), checkPayment(id), recheckPayments()]); const until = (await P()).until;
    await Promise.all([planOf(w), planOf(w), plansTick(), plansTick()]); await send(e(1)); await send(e(9)); await processEvents(); expect(+(await P()).until).toBe(+until); expect(days(until)).toBeLessThanOrEqual(32);
    expect(await q(`SELECT 1 FROM payments WHERE status='confirmed'`)).toHaveLength(1); expect(await q(`SELECT 1 FROM subscription_periods WHERE ends_at IS NOT NULL`)).toHaveLength(1); expect(await q(`SELECT 1 FROM payment_events`)).toHaveLength(4);
    const bad = JSON.stringify(e(5)); await expect(receiveEvent(account, bad, { current: null, legacy: "0".repeat(128) })).rejects.toThrow(/signature/);
  });
  it("and money sent twice goes to a person, not to a second month", async () => {
    const tok = (await payNext(w, u)).url!.split("/").pop()!, a = (await startPayment(tok, null)).url!; await q(`UPDATE payments SET created_at=now() - interval '40 minutes'`); const b = (await startPayment(tok, null)).url!; expect(await finish(a)).toBe("confirmed"); expect(await finish(b)).toBe("review"); expect(days((await P()).until)).toBeLessThanOrEqual(32);
  });
  it("takes the month back after a full refund, once", async () => {
    const url = (await startPayment((await payNext(w, u)).url!.split("/").pop()!, null)).url!, ref = url.split("/").pop()!; await finish(url); expect((await P()).state).toBe("active"); refunds.push({ transaction: txs.get(ref)!.id, amount: 500_000, status: "processed" }); const id = (await q1<{ id: string }>(`SELECT id FROM payments`))!.id; await checkPayment(id); await checkPayment(id); expect((await P()).state).toBe("due");
  });
});

describe("after the plan has ended", () => {
  it("everything can still be read and downloaded, and money can be recorded", async () => {
    await P(); await shift(60); expect((await P()).state).toBe("ended"); let n = 0; for await (const e of exportEntries(w, u)) { for await (const x of e.data) n += x.length; } expect(n).toBeGreaterThan(500);
    await assertPlan(w, "/api/payments", "POST", async () => "payment.record"); await assertPlan(w, "/api/mine", "POST", async () => "reply"); await expect(assertPlan(w, "/api/orders", "POST", async () => "create")).rejects.toMatchObject({ status: 402 });
  });
});

describe("the owner's numbers", () => {
  it("come from paid invoices, without free ones, and a year counts as twelve parts", async () => {
    expect(await planReport()).toMatchObject({ recurring: [], churn: { had: 0, left: 0 }, payments: [] }); await choosePlan(w, u, { planId: starter, every: "year" }); await payNext(w, u); expect((await planReport())!.outstanding).toMatchObject([{ business: "Kemi Styles", owed: "5000000" }]); await byHand();
    let r = (await planReport())!; expect(r.recurring).toEqual([{ currency: "NGN", monthly: "416667", businesses: 1 }]); expect(r.received).toEqual([{ currency: "NGN", amount: "5000000" }]); expect(r.payments).toMatchObject([{ source: "transfer", amount: "5000000", auto: false }]); expect(r.renewals).toHaveLength(0);
    await shift(330); await choosePlan(w, u, { planId: starter, every: "month" }); await payNext(w, u); await byHand(); expect((await planReport())!.recurring).toEqual([{ currency: "NGN", monthly: "416667", businesses: 1 }]); // paid ahead, still one business
    await q(`DELETE FROM subscription_periods WHERE months=1`); await shift(10); r = (await planReport())!; expect(r.churn).toEqual({ had: 1, left: 0 }); expect(r.renewals).toHaveLength(1); await shift(40); expect((await planReport())!.churn).toEqual({ had: 1, left: 1 }); await setComp(owner, w, true); expect((await planReport())!).toMatchObject({ recurring: [], churn: { left: 0 } });
  });
});
