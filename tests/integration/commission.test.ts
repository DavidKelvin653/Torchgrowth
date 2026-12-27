import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1, tx } from "@/lib/db";
import { needed } from "@/lib/roles";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { upsertContact } from "@/domain/customers";
import { dispatchQueue } from "@/messaging/core";
import { receiveInbound, setThreadStatus } from "@/messaging/inbox";
import { answerQuote, cancelDoc, createDoc, getDoc, invoiceFromQuote } from "@/payments/invoices";
import { recordManual, recordManualRefund, voidManual } from "@/payments/payments";
import { addTarget, addTeam, balances, coming, commissionTick, decide, goals, groups, history, listRules, moneyChanged, payouts, recordPayout, saleOf, saveRule, saveSeller, saveSettings, setSale, statement, statementText, stopTarget, stopTeam, syncBonuses, syncSale, voidPayout, withoutSeller, type Who } from "@/payments/commission";
import { sendDoc } from "@/payments/reminders";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let ws: string, owner: string, kemi: string, ada: string;
const today = () => new Date().toISOString().slice(0, 10), month = () => today().slice(0, 7), boss = (): Who => ({ id: owner, role: "owner" }), W = () => ({ id: ws, name: "Good Homes" });
const pct = (rate_bp: number) => ({ type: "percent" as const, rate_bp }), fix = (amount: number, per: "item" | "sale", currency = "NGN") => ({ type: "fixed" as const, amount, per, currency });
const member = async (email: string, role: string) => { const u = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,'x','member') RETURNING id`, [email]))!.id; await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3)`, [ws, u, role]); return u; };
const doc = async (by: string, content: object = {}, o: object = {}) => { const { id } = await createDoc(ws, by, { kind: "invoice", contactId: ada, currency: "NGN", content: { items: [{ name: "Plot", quantity: 1, unitPrice: 1_000_000 }], ...content }, ...o }); await sendDoc(ws, owner, id, false); return id; };
const pay = (id: string, amount: number, paidAt = new Date().toISOString()) => recordManual(ws, { id: owner, name: "o" }, { invoiceId: id, source: "cash", amount, paidAt, key: randomUUID() });
const seller = async (userId: string | null, rate = 500, name = "Kemi", o: object = {}) => (await saveSeller(ws, owner, { userId, name, term: pct(rate), ...o })).id;
/** pending, approved, payable, paid, declined */
const bal = async (s: string) => { const b = (await balances(ws, s))[0]; return b ? [b.pending, b.approved, b.payable, b.paid, b.declined].map(Number) : null; };
const waiting = async (s: string | null = null) => (await groups(ws, { sellerId: s, status: ["pending"] })).map((g) => ({ source: g.source, sellerId: g.seller_id, currency: g.currency, amount: Number(g.amount) }));
const approve = async (s: string | null = null, who = boss(), tell = false) => decide(W(), who, { decision: "approve", tell, items: await waiting(s) });
const out = (sellerId: string, amount: number, o: object = {}, who = boss()) => recordPayout(W(), who, { id: randomUUID(), sellerId, currency: "NGN", amount, paidOn: today(), method: "transfer", ...o });
const full = [{ sellerId: "", shareBp: 10_000 }], all = (sellerId: string) => [{ ...full[0]!, sellerId }];
const product = async (name: string, kind = "other") => (await q1<{ id: string }>(`INSERT INTO products(workspace_id, name, kind) VALUES ($1,$2,$3) RETURNING id`, [ws, name, kind]))!.id;
const mail = () => q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name, from_email) VALUES ($1,'email','simulated','ready','Good Homes','hi@good.test')`, [ws]);
const lines = (invoiceId: string) => q<{ amount: string; reverses: string | null }>(`SELECT amount, reverses FROM commission_entries WHERE invoice_id=$1 ORDER BY n`, [invoiceId]);
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes", "UTC"); kemi = await member("kemi@x.test", "editor"); ada = (await upsertContact(ws, "t", { name: "Ada Obi", phone: "+2348030000001" }, "owner")).contact.id; });

describe("what is earned", () => {
  it("follows every part a customer pays, on the rates of the first day", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`, { discount: 100_000, taxRate: 750, delivery: 50_000 }), total = Number((await getDoc(ws, id)).invoice.total); expect(total).toBe(1_017_500); expect(await saleOf(ws, (await getDoc(ws, id)).invoice)).toMatchObject({ shares: [{ seller_id: s, share_bp: 10_000 }], fixed: false });
    await pay(id, 254_375); expect(await bal(s)).toEqual([11_250, 0, 0, 0, 0]); expect([...(await coming(ws, s)).values()]).toEqual([33_750]);
    await saveSeller(ws, owner, { id: s, name: "Kemi", term: pct(900) }); await pay(id, 254_375); await pay(id, 508_750); expect(await bal(s)).toEqual([45_000, 0, 0, 0, 0]); expect([...(await coming(ws, s)).values()]).toEqual([]); // 5% of 900,000 still, not 9%
    await pay(await doc(`user:${kemi}`), 1_000_000); expect((await bal(s))![0]).toBe(135_000);
  });
  it("can wait until everything is paid", async () => {
    const s = await seller(kemi); await saveSettings(ws, owner, { counts: "full", holdDays: 0 }); const id = await doc(`user:${kemi}`); await pay(id, 400_000); expect(await bal(s)).toBeNull(); await pay(id, 600_000); expect(await bal(s)).toEqual([50_000, 0, 0, 0, 0]);
    await saveSettings(ws, owner, { counts: "each", holdDays: 0 }); const p = await pay(await doc(`user:${kemi}`), 100_000); expect((await bal(s))![0]).toBe(55_000); await voidManual(ws, owner, p.id, "mistake"); expect((await bal(s))![0]).toBe(50_000);
  });
  it("adds nothing when the same event arrives again, also at the same moment", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`), key = randomUUID(), again = () => recordManual(ws, { id: owner, name: "o" }, { invoiceId: id, source: "cash", amount: 500_000, paidAt: new Date().toISOString(), key }); await Promise.all([again(), again(), again()].map((p) => p.catch(() => null)));
    const i = async () => tx(async (c) => { const x = (await q1<never>(`SELECT * FROM invoices WHERE id=$1 FOR UPDATE`, [id], c))!; await moneyChanged(c, { ...x as object, received: 0 } as never, 500_000); await syncSale(c, id); }); await Promise.all([i(), i(), i()]); expect(await lines(id)).toEqual([{ amount: "25000", reverses: null }]); expect(await bal(s)).toEqual([25_000, 0, 0, 0, 0]);
  });
  it("never counts test invoices, sales before someone was added, or people who were stopped", async () => {
    const p = await pay(await doc(`user:${kemi}`), 1_000_000), s = await seller(kemi); await recordManualRefund(ws, owner, p.id, 100); expect(await bal(s)).toBeNull();
    const t = await doc(`user:${kemi}`, {}, { test: true }); await expect(setSale(ws, boss(), { invoiceId: t, shares: all(s) })).rejects.toMatchObject({ code: "TEST" });
    await saveSeller(ws, owner, { id: s, name: "Kemi", active: false }); await pay(await doc(`user:${kemi}`), 1_000_000); expect(await bal(s)).toBeNull();
  });
});

describe("rates", () => {
  it("differ by item, kind of item, person and business, and one sale can have its own", async () => {
    const plot = await product("Plot"), survey = await product("Survey", "service"), s = await seller(kemi, 100); await saveRule(ws, owner, { term: pct(50) }); await saveRule(ws, owner, { productKind: "service", term: fix(7_000, "item") }); await saveRule(ws, owner, { productId: plot, term: pct(200) }); await saveRule(ws, owner, { productId: plot, sellerId: s, term: pct(300) });
    const items = [{ name: "Plot", quantity: 1, unitPrice: 1_000_000, productId: plot }, { name: "Survey", quantity: 2, unitPrice: 100_000, productId: survey }, { name: "Fence", quantity: 1, unitPrice: 50_000 }], id = await doc(`user:${kemi}`, { items }); await pay(id, 1_250_000); expect((await bal(s))![0]).toBe(30_000 + 14_000 + 500);
    await setSale(ws, boss(), { invoiceId: id, shares: all(s), own: fix(20_000, "sale") }); expect((await bal(s))![0]).toBe(20_000); await expect(setSale(ws, boss(), { invoiceId: id, shares: all(s), own: fix(1, "sale", "USD") })).rejects.toMatchObject({ code: "CURRENCY" });
    await saveRule(ws, owner, { productId: plot, sellerId: s, term: null }); await setSale(ws, boss(), { invoiceId: id, shares: all(s) }); expect((await bal(s))![0]).toBe(44_500); expect(await listRules(ws)).toHaveLength(4); // the sale keeps the copy it started with
    const bello = await saveSeller(ws, owner, { name: "Bello" }); await setSale(ws, boss(), { invoiceId: id, shares: all(bello.id) }); expect((await bal(bello.id))![0]).toBe(20_000 + 14_000 + 250); expect((await bal(s))![0]).toBe(0);
  });
  it("are nobody's until the owner writes one", async () => { const s = (await saveSeller(ws, owner, { userId: kemi, name: "Kemi" })).id; await pay(await doc(`user:${kemi}`), 1_000_000); expect(await listRules(ws)).toEqual([]); expect(await bal(s)).toBeNull(); });
});

describe("who sold it", () => {
  it("is the person with the customer's chat, and stays so when the chat moves on", async () => {
    const tunde = await member("tunde@x.test", "staff"), s = await seller(kemi), s2 = await seller(tunde, 1000, "Tunde"), t = await receiveInbound(ws, "whatsapp", "+2348030000001", "Hi", { simulated: true }); await setThreadStatus(ws, t.threadId, "open", `user:${kemi}`);
    const id = await doc(`user:${owner}`); await pay(id, 500_000); await setThreadStatus(ws, t.threadId, "open", `user:${tunde}`); await pay(id, 500_000); expect(await bal(s)).toEqual([50_000, 0, 0, 0, 0]); expect(await bal(s2)).toBeNull(); await pay(await doc("agent:sales"), 1_000_000); expect((await bal(s2))![0]).toBe(100_000);
  });
  it("can be said on a quote and carries to the invoice, and a missed sale is easy to find", async () => {
    const s = await seller(null, 500, "Mr Bello"), quote = await doc(`user:${owner}`, {}, { kind: "quote" }); await setSale(ws, boss(), { invoiceId: quote, shares: all(s), own: pct(250) }); await answerQuote((await getDoc(ws, quote)).invoice.public_token, true);
    const { id } = await invoiceFromQuote(ws, "t", quote); await sendDoc(ws, owner, id, false); await pay(id, 1_000_000); expect((await bal(s))![0]).toBe(25_000);
    const lost = await doc(`user:${owner}`); await pay(lost, 1_000_000); expect((await withoutSeller(ws)).map((x) => x.id)).toEqual([lost]); await setSale(ws, boss(), { invoiceId: lost, shares: all(s) }); expect(await withoutSeller(ws)).toEqual([]); expect((await bal(s))![0]).toBe(75_000);
    await setSale(ws, boss(), { invoiceId: lost, shares: [] }); expect((await bal(s))![0]).toBe(25_000); expect(await withoutSeller(ws)).toEqual([]);
  });
  it("can be shared by a team, each on their own rate", async () => {
    const s = await seller(kemi, 500), b = await seller(null, 1000, "Bello"), c = await seller(null, 500, "Chi"), add = (members: object[], auto = true) => addTeam(ws, owner, { name: "Lekki", auto, members });
    await expect(add([{ sellerId: s, shareBp: 6000 }, { sellerId: b, shareBp: 3000 }])).rejects.toMatchObject({ code: "SHARES" }); await expect(add([{ sellerId: s, shareBp: 5000 }, { sellerId: s, shareBp: 5000 }])).rejects.toMatchObject({ code: "TWICE" }); const t = await add([{ sellerId: s, shareBp: 6000 }, { sellerId: b, shareBp: 4000 }]); await expect(add([{ sellerId: s, shareBp: 5000 }, { sellerId: c, shareBp: 5000 }])).rejects.toMatchObject({ code: "TWO_TEAMS" });
    const id = await doc(`user:${kemi}`); await pay(id, 500_000); expect([await bal(s), await bal(b)]).toEqual([[15_000, 0, 0, 0, 0], [20_000, 0, 0, 0, 0]]); await stopTeam(ws, owner, t.id); await pay(id, 500_000); expect([(await bal(s))![0], (await bal(b))![0]]).toEqual([30_000, 40_000]);
    await pay(await doc(`user:${kemi}`), 1_000_000); expect([(await bal(s))![0], (await bal(b))![0]]).toEqual([80_000, 40_000]);
  });
});

describe("refunds and cancelled sales", () => {
  it("take back what waits first, and what was paid comes off the next payment", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`), p1 = await pay(id, 600_000); await approve(); await out(s, 30_000); const p2 = await pay(id, 400_000); expect(await bal(s)).toEqual([20_000, 0, 0, 30_000, 0]);
    await recordManualRefund(ws, owner, p2.id, 200_000); expect(await bal(s)).toEqual([10_000, 0, 0, 30_000, 0]); await recordManualRefund(ws, owner, p1.id, 400_000); expect(await bal(s)).toEqual([0, 0, -10_000, 30_000, 0]);
    await expect(out(s, 1)).rejects.toMatchObject({ code: "CHANGED" }); await pay(await doc(`user:${kemi}`), 1_000_000); await approve(); expect(await bal(s)).toEqual([0, 0, 40_000, 30_000, 0]);
    await expect(out(s, 50_000, { leave: [`invoice:${id}`] })).rejects.toMatchObject({ code: "DEDUCTION" }); await out(s, 40_000); expect(await bal(s)).toEqual([0, 0, 0, 70_000, 0]); expect((await lines(id)).reduce((n, l) => n + Number(l.amount), 0)).toBe(20_000);
  });
  it("take back everything when all is given back or the invoice is cancelled", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`), p = await pay(id, 500_000); await approve(); expect(await bal(s)).toEqual([0, 0, 25_000, 0, 0]); await recordManualRefund(ws, owner, p.id, 500_000); expect(await bal(s)).toEqual([0, 0, 0, 0, 0]);
    const l = await lines(id); expect(l.map((x) => x.amount)).toEqual(["25000", "-25000"]); expect(l[1]!.reverses).toBeTruthy(); 
    const gone = await doc(`user:${kemi}`), v = await pay(gone, 300_000); expect((await bal(s))![0]).toBe(15_000); await voidManual(ws, owner, v.id, "mistake"); await cancelDoc(ws, `user:${owner}`, gone); expect(await bal(s)).toEqual([0, 0, 0, 0, 0]); await expect(setSale(ws, boss(), { invoiceId: gone, shares: all(s) })).rejects.toMatchObject({ code: "CLOSED" });
  });
});

describe("approving and paying", () => {
  it("a yes counts for exactly the amount that was seen, and can be a no or taken back", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`); await pay(id, 200_000); const seen = await waiting(); await pay(id, 200_000); await expect(decide(W(), boss(), { decision: "approve", items: seen })).rejects.toMatchObject({ code: "CHANGED" }); expect(await bal(s)).toEqual([20_000, 0, 0, 0, 0]);
    const now = await waiting(); expect((await Promise.allSettled([1, 2].map(() => decide(W(), boss(), { decision: "approve", items: now })))).map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]); expect(await bal(s)).toEqual([0, 0, 20_000, 0, 0]);
    await pay(id, 600_000); const rest = await waiting(); await decide(W(), boss(), { decision: "decline", items: rest }); expect(await bal(s)).toEqual([0, 0, 20_000, 0, 30_000]); await out(s, 20_000); await decide(W(), boss(), { decision: "reopen", items: rest }); await approve(); expect(await bal(s)).toEqual([0, 0, 30_000, 20_000, 0]);
  });
  it("can hold money back for some days", async () => {
    const s = await seller(kemi); await saveSettings(ws, owner, { counts: "each", holdDays: 14 }); await pay(await doc(`user:${kemi}`), 1_000_000); await approve(); expect(await bal(s)).toEqual([0, 50_000, 0, 0, 0]); await expect(out(s, 50_000)).rejects.toMatchObject({ code: "CHANGED" });
  });
  it("is written down once, as an expense without a name, and a mistake can be taken out", async () => {
    const s = await seller(kemi), a = await doc(`user:${kemi}`), b = await doc(`user:${kemi}`); await pay(a, 1_000_000); await pay(b, 600_000); await approve(); await expect(out(s, 80_001)).rejects.toMatchObject({ code: "CHANGED" }); await expect(out(s, 80_000, { paidOn: "2999-01-01" })).rejects.toMatchObject({ code: "FUTURE" });
    const id = randomUUID(), first = { id, leave: [`invoice:${b}`], reference: "TRF-1" }; const r = await Promise.all([out(s, 50_000, first), out(s, 50_000, first)]); expect(r.map((x) => x.created).sort()).toEqual([false, true]); expect(await bal(s)).toEqual([0, 0, 30_000, 50_000, 0]);
    await expect(out(s, 30_000, { reference: "trf-1" })).rejects.toMatchObject({ code: "SAME_REFERENCE" }); expect((await Promise.allSettled([out(s, 30_000), out(s, 30_000)])).filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await q(`SELECT amount, category, note FROM expenses WHERE removed_at IS NULL ORDER BY amount`)).toEqual([{ amount: "30000", category: "Commission", note: null }, { amount: "50000", category: "Commission", note: null }]);
    await voidPayout(ws, boss(), id); expect(await bal(s)).toEqual([0, 0, 50_000, 30_000, 0]); expect(await q(`SELECT 1 FROM expenses WHERE removed_at IS NULL`)).toHaveLength(1); await out(s, 50_000, { reference: "TRF-1" }); expect(await payouts(ws, s)).toHaveLength(2);
  });
  it("never lets anyone change a line of the ledger", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`); await pay(id, 1_000_000); await approve(); await out(s, 50_000); for (const set of ["amount=1", "currency='USD'", `source='invoice:x'`, `payout_id='${randomUUID()}'`]) await expect(q(`UPDATE commission_entries SET ${set}`)).rejects.toThrow(); expect(await bal(s)).toEqual([0, 0, 0, 50_000, 0]);
  });
  it("a manager decides for others but never for themselves, and only the owner sets rates", async () => {
    const m = await member("m@x.test", "manager"), who: Who = { id: m, role: "manager" }, mine = await seller(m, 1000, "Me"), s = await seller(kemi), id = await doc(`user:${kemi}`); await pay(id, 1_000_000); const own = { code: "OWN_COMMISSION" };
    await expect(setSale(ws, who, { invoiceId: id, shares: all(mine) })).rejects.toMatchObject(own); await expect(setSale(ws, who, { invoiceId: id, shares: [{ sellerId: s, shareBp: 5000 }, { sellerId: mine, shareBp: 5000 }] })).rejects.toMatchObject(own); await setSale(ws, boss(), { invoiceId: id, shares: all(mine) }); await expect(setSale(ws, who, { invoiceId: id, shares: all(mine), own: pct(9000) })).rejects.toMatchObject(own);
    await expect(approve(mine, who)).rejects.toMatchObject(own); await approve(mine); await expect(out(mine, 100_000, {}, who)).rejects.toMatchObject(own); const p = await out(mine, 100_000); await expect(voidPayout(ws, who, p.id)).rejects.toMatchObject(own);
    await pay(await doc(`user:${kemi}`), 1_000_000); await approve(s, who); expect((await out(s, 50_000, {}, who)).created).toBe(true);
    for (const op of ["seller.save", "rate", "team.add", "team.stop", "goal.add", "goal.stop", "settings"]) expect(needed("/api/commission", "POST", op)).toBe("owner"); for (const op of ["sale.set", "decide", "paid", "paid.undo", "x"]) expect(needed("/api/commission", "POST", op)).toBe("manager");
  });
  it("keeps brands apart", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`); await pay(id, 1_000_000); const other = await seedWorkspace(owner, "Other"), O = { id: other, name: "Other" }, no = { status: 404 }; expect([await balances(other), await groups(other), await history(other), await payouts(other, s)]).toEqual([[], [], [], []]); expect((await statement(other, s, month())).rows).toEqual([]);
    await expect(saveSeller(other, owner, { id: s, name: "x" })).rejects.toMatchObject(no); await expect(saveSeller(other, owner, { userId: kemi, name: "x" })).rejects.toMatchObject(no); await expect(saveRule(other, owner, { sellerId: s, term: pct(1) })).rejects.toMatchObject(no); await expect(saveRule(other, owner, { productId: await product("P"), term: pct(1) })).rejects.toMatchObject(no); await expect(setSale(other, boss(), { invoiceId: id, shares: [] })).rejects.toMatchObject(no);
    await expect(decide(O, boss(), { decision: "approve", items: await waiting() })).rejects.toMatchObject({ code: "CHANGED" }); await approve(); await expect(recordPayout(O, boss(), { id: randomUUID(), sellerId: s, currency: "NGN", amount: 50_000, paidOn: today(), method: "cash" })).rejects.toMatchObject(no); const p = await out(s, 50_000); await expect(voidPayout(other, boss(), p.id)).rejects.toMatchObject(no);
  });
});

describe("goals", () => {
  const goal = (o: object = {}) => addTarget(ws, owner, { name: "A million", period: "month", metric: "collected", goal: 1_000_000, currency: "NGN", reward: { type: "fixed", amount: 25_000 }, ...o });
  it("add a bonus once when reached, and take it back after a refund", async () => {
    const s = await seller(kemi, 0), t = await goal(), id = await doc(`user:${kemi}`), last = await pay(id, 900_000); await syncBonuses(ws); expect(await bal(s)).toBeNull(); expect((await goals(ws, s))[0]).toMatchObject({ done: 900_000, goal: 1_000_000, bonus: 0 });
    const p = await pay(id, 100_000); await Promise.all([syncBonuses(ws), syncBonuses(ws)]); expect(await bal(s)).toEqual([25_000, 0, 0, 0, 0]); await approve(); await out(s, 25_000); await recordManualRefund(ws, owner, p.id, 100_000); await syncBonuses(ws); expect(await bal(s)).toEqual([0, 0, -25_000, 25_000, 0]);
    await stopTarget(ws, owner, t.id); expect(await goals(ws)).toHaveLength(1); await expect(stopTarget(ws, owner, t.id)).rejects.toMatchObject({ status: 404 }); expect(last.id).toBeTruthy();
  });
  it("can be for a team together, count sales, or pay a percentage", async () => {
    const s = await seller(kemi, 0), b = await seller(null, 0, "Bello"), team = await addTeam(ws, owner, { name: "T", auto: false, members: [{ sellerId: s, shareBp: 7000 }, { sellerId: b, shareBp: 3000 }] }); await goal({ teamId: team.id, metric: "sales", goal: 2 }); await goal({ sellerId: b, goal: 500_000, reward: { type: "percent", rateBp: 100 }, period: "quarter" });
    await pay(await doc(`user:${kemi}`), 1_000_000); const id = await doc(`user:${owner}`); await setSale(ws, boss(), { invoiceId: id, shares: all(b) }); await pay(id, 999_999); await syncBonuses(ws); expect([await bal(s), await bal(b)]).toEqual([null, [9_999, 0, 0, 0, 0]]);
    await pay(id, 1); await syncBonuses(ws); expect([(await bal(s))![0], (await bal(b))![0]]).toEqual([17_500, 7_500 + 10_000]); expect((await goals(ws, s)).map((g) => [g.sellerId, g.done])).toEqual([[null, 2]]);
  });
  it("do not count money from before they started", async () => { const s = await seller(kemi, 0), id = await doc(`user:${kemi}`); await pay(id, 1_000_000, new Date(Date.now() - 40 * 86_400_000).toISOString()); await goal(); expect(await bal(s)).toBeNull(); });
});

describe("telling people", () => {
  it("a statement adds up, and the history says who decided", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`), p = await pay(id, 1_000_000); await approve(); await out(s, 50_000, { reference: "TRF-9" }); await recordManualRefund(ws, owner, p.id, 200_000);
    const m = await statement(ws, s, month()); expect(m.rows).toEqual([{ currency: "NGN", opening: 0, earned: 40_000, paid: 50_000, closing: -10_000 }]); expect(m.paid[0]).toMatchObject({ amount: "50000", reference: "TRF-9" }); expect(statementText("Good Homes", "Kemi", m)).toContain("Ada Obi"); await expect(statement(ws, s, "2027-13")).rejects.toMatchObject({ code: "MONTH" });
    const next = new Date(Date.UTC(Number(month().slice(0, 4)), Number(month().slice(5)), 1)).toISOString().slice(0, 7); expect((await statement(ws, s, next)).rows).toEqual([{ currency: "NGN", opening: -10_000, earned: 0, paid: 0, closing: -10_000 }]);
    expect((await history(ws)).map((h) => h.action)).toEqual(expect.arrayContaining(["commission.paid", "commission.approve", "commission.rate", "commission.person_added"])); expect((await history(ws))[0]).toMatchObject({ who: expect.stringContaining("@"), about: "Kemi" });
  });
  it("sends one message for each event, only to someone who agreed, and never into the shared inbox", async () => {
    await expect(seller(null, 500, "X", { mayMessage: true })).rejects.toMatchObject({ code: "NO_ADDRESS" }); const s = await seller(kemi, 500, "Kemi Ade", { phone: "0803 999 1111", email: "kemi@x.test" }); await pay(await doc(`user:${kemi}`), 1_000_000); expect((await approve(s, boss(), true)).told[0]).toMatch(/not agreed/); expect(await q(`SELECT 1 FROM outbound_messages WHERE seller_id IS NOT NULL`)).toEqual([]);
    await saveSeller(ws, owner, { id: s, name: "Kemi Ade", phone: "0803 999 1111", email: "kemi@x.test", mayMessage: true }); expect((await out(s, 50_000, { tell: true })).told).toMatch(/not set up/);
    await mail(); await pay(await doc(`user:${kemi}`), 1_000_000); expect((await approve(s, boss(), true)).told[0]).toMatch(/told by email \(simulated/); const id = randomUUID(); await out(s, 50_000, { id, tell: true }); expect((await out(s, 50_000, { id, tell: true })).told).toBeNull();
    const before = await q(`SELECT 1 FROM inbox_messages`); await dispatchQueue(); await dispatchQueue(); const m = await q<{ body: string; status: string; reason: string | null }>(`SELECT body, status, reason FROM outbound_messages WHERE seller_id=$1 ORDER BY queued_at`, [s]); expect(m.map((x) => x.status)).toEqual(["sent", "sent"]); expect(m[1]!.body).toBe("Hello Kemi, Good Homes wrote down a commission payment of ₦500 to you. If you did not receive it, please tell them."); expect(await q(`SELECT 1 FROM inbox_messages`)).toHaveLength(before.length);
  });
  it("checks again before a message leaves", async () => {
    const s = await seller(kemi, 500, "Kemi", { email: "kemi@x.test", mayMessage: true }); await mail(); await pay(await doc(`user:${kemi}`), 1_000_000); await approve(); const p = await out(s, 50_000, { tell: true }); await voidPayout(ws, boss(), p.id); await dispatchQueue(); expect(await q(`SELECT status, reason FROM outbound_messages WHERE seller_id=$1`, [s])).toEqual([{ status: "blocked", reason: "The payment was taken out again" }]);
  });
  it("tells the owner once a month without names or amounts, and an agent only ever learns counts", async () => {
    await seller(kemi, 500, "Kemi Private"); await pay(await doc(`user:${kemi}`), 1_000_000); expect([await commissionTick(), await commissionTick()]).toEqual([1, 0]); const n = await q<{ message: string }>(`SELECT message FROM notifications WHERE kind='commission'`); expect(n).toHaveLength(1); expect(n[0]!.message).not.toMatch(/Kemi|₦/);
    const r = JSON.stringify(await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "sales" }, "commission_overview", {})); expect(r).toContain('"approvalsWaiting":1'); expect(r).not.toMatch(/Kemi|₦/);
  });
});
