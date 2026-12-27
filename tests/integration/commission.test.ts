import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { upsertContact } from "@/domain/customers";
import { receiveInbound, setThreadStatus } from "@/messaging/inbox";
import { answerQuote, createDoc, getDoc, invoiceFromQuote } from "@/payments/invoices";
import { recordManual, recordManualRefund, voidManual } from "@/payments/payments";
import { balances, commissionTick, listSellers, recordPayout, saleOf, saveCounts, saveSeller, sellerSales, setSale, statement, voidPayout, withoutSeller } from "@/payments/commission";
import { sendDoc } from "@/payments/reminders";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let ws: string, owner: string, kemi: string, ada: string;
const today = () => new Date().toISOString().slice(0, 10), boss = () => ({ id: owner, role: "owner" as const });
const member = async (email: string, role: string) => { const u = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,'x','member') RETURNING id`, [email]))!.id; await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3)`, [ws, u, role]); return u; };
const doc = async (by: string, content: object = {}, o: object = {}) => { const { id } = await createDoc(ws, by, { kind: "invoice", contactId: ada, currency: "NGN", content: { items: [{ name: "Plot", quantity: 1, unitPrice: 1_000_000 }], ...content }, ...o }); await sendDoc(ws, owner, id, false); return id; };
const pay = (id: string, amount: number) => recordManual(ws, { id: owner, name: "o" }, { invoiceId: id, source: "cash", amount, paidAt: new Date().toISOString(), key: randomUUID() });
const seller = async (userId: string | null, rateBp = 500, name = "Kemi") => (await saveSeller(ws, owner, { userId, name, rateBp })).id;
const bal = async (s: string) => { const b = (await balances(ws, s))[0]; return b ? [Number(b.earned), Number(b.paid), Number(b.owed), Number(b.coming)] : null; };
const paid = (sellerId: string, amount: number, id = randomUUID(), who: { id: string; role: "owner" | "manager" } = boss()) => recordPayout(ws, who, { id, sellerId, currency: "NGN", amount, paidOn: today() });
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes", "UTC"); kemi = await member("kemi@x.test", "editor"); ada = (await upsertContact(ws, "t", { name: "Ada Obi", phone: "+2348030000001" }, "owner")).contact.id; });

describe("what is earned", () => {
  it("is a share of the goods only, when all is paid, on the terms of that day", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`, { discount: 100_000, taxRate: 750, delivery: 50_000 }); expect(await saleOf(ws, (await getDoc(ws, id)).invoice)).toMatchObject({ seller_id: s, fixed: false });
    await pay(id, 500_000); expect(await bal(s)).toEqual([0, 0, 0, 45_000]);
    await saveSeller(ws, owner, { id: s, name: "Kemi", rateBp: 900 }); await saveCounts(ws, owner, "each"); await pay(id, 517_500); expect(await bal(s)).toEqual([45_000, 0, 45_000, 0]); // 5% of 900,000, not 9%
    const p = await pay(await doc(`user:${kemi}`, { deposit: 250_000 }), 250_000); expect(await bal(s)).toEqual([67_500, 0, 67_500, 67_500]); // new sale: 9%, with each payment
    await voidManual(ws, owner, p.id, "mistake"); expect(await bal(s)).toEqual([45_000, 0, 45_000, 90_000]);
  });
  it("goes down with a refund, also after it was paid out", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`), p = await pay(id, 1_000_000); await paid(s, 50_000); await recordManualRefund(ws, owner, p.id, 400_000); expect(await bal(s)).toEqual([30_000, 50_000, -20_000, 0]);
    await recordManualRefund(ws, owner, p.id, 600_000).catch(() => recordManualRefund(ws, owner, p.id, 1_000_000)); expect((await bal(s))![0]).toBe(0); await expect(paid(s, 1)).rejects.toMatchObject({ code: "TOO_MUCH" });
  });
  it("never counts test invoices, sales made before someone was added, or people who were stopped", async () => {
    const old = await doc(`user:${kemi}`), p = await pay(old, 1_000_000), s = await seller(kemi); await recordManualRefund(ws, owner, p.id, 100); expect(await bal(s)).toBeNull();
    const t = await doc(`user:${kemi}`, {}, { test: true }); await expect(setSale(ws, boss(), { invoiceId: t, sellerId: s })).rejects.toMatchObject({ code: "TEST" });
    await saveSeller(ws, owner, { id: s, name: "Kemi", rateBp: 500, active: false }); await pay(await doc(`user:${kemi}`), 1_000_000); expect(await bal(s)).toBeNull();
  });
});

describe("who sold it", () => {
  it("is the person with the customer's chat, and stays so when the chat moves on", async () => {
    const tunde = await member("tunde@x.test", "staff"), s = await seller(kemi), s2 = await seller(tunde, 1000, "Tunde"), t = await receiveInbound(ws, "whatsapp", "+2348030000001", "Hi", { simulated: true }); await setThreadStatus(ws, t.threadId, "open", `user:${kemi}`);
    const id = await doc(`user:${owner}`); await pay(id, 1_000_000); await setThreadStatus(ws, t.threadId, "open", `user:${tunde}`); expect(await bal(s)).toEqual([50_000, 0, 50_000, 0]); expect(await bal(s2)).toBeNull();
    await pay(await doc("agent:sales"), 1_000_000); expect(await bal(s2)).toEqual([100_000, 0, 100_000, 0]);
  });
  it("can be said on a quote, for someone outside Torch, at another percentage, and carries to the invoice", async () => {
    const s = await seller(null, 500, "Mr Bello"), quote = await doc(`user:${owner}`, {}, { kind: "quote" }); await setSale(ws, boss(), { invoiceId: quote, sellerId: s, rateBp: 250 }); await answerQuote((await getDoc(ws, quote)).invoice.public_token, true);
    const { id } = await invoiceFromQuote(ws, "t", quote); await sendDoc(ws, owner, id, false); await pay(id, 1_000_000); expect(await bal(s)).toEqual([25_000, 0, 25_000, 0]);
    const lost = await doc(`user:${owner}`); await pay(lost, 1_000_000); expect((await withoutSeller(ws)).map((x) => x.id)).toEqual([lost]); await setSale(ws, boss(), { invoiceId: lost, sellerId: s }); expect(await withoutSeller(ws)).toEqual([]); expect((await bal(s))![0]).toBe(75_000);
    await setSale(ws, boss(), { invoiceId: lost, sellerId: null }); expect((await bal(s))![0]).toBe(25_000); expect(await withoutSeller(ws)).toEqual([]);
  });
});

describe("paying out", () => {
  it("is written down once, never above what is owed, as an expense without a name, and can be taken out", async () => {
    const s = await seller(kemi); await pay(await doc(`user:${kemi}`), 1_000_000); await expect(paid(s, 50_001)).rejects.toMatchObject({ code: "TOO_MUCH" });
    const key = randomUUID(); await Promise.all([paid(s, 30_000, key), paid(s, 30_000, key)]); expect(await bal(s)).toEqual([50_000, 30_000, 20_000, 0]); expect((await Promise.allSettled([paid(s, 15_000), paid(s, 15_000)])).filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await q(`SELECT amount, category, note FROM expenses WHERE removed_at IS NULL ORDER BY amount`)).toEqual([{ amount: "15000", category: "Commission", note: null }, { amount: "30000", category: "Commission", note: null }]);
    await voidPayout(ws, boss(), key); expect((await bal(s))![1]).toBe(15_000); expect(await q(`SELECT 1 FROM expenses WHERE removed_at IS NULL`)).toHaveLength(1);
    expect(statement("Good Homes", (await listSellers(ws))[0]!, await balances(ws, s), await sellerSales(ws, s))).toContain("INV-0001, Ada Obi: ₦500 (5% of ₦10,000)");
  });
  it("a manager can do it for others but never for themselves, and only the owner sets percentages", async () => {
    const m = await member("m@x.test", "manager"), who = { id: m, role: "manager" as const }, mine = await seller(m, 1000, "Me"), s = await seller(kemi), id = await doc(`user:${kemi}`); await pay(id, 1_000_000);
    await expect(setSale(ws, who, { invoiceId: id, sellerId: mine })).rejects.toMatchObject({ code: "OWN_COMMISSION" }); await setSale(ws, boss(), { invoiceId: id, sellerId: mine }); await expect(setSale(ws, who, { invoiceId: id, sellerId: mine, rateBp: 9000 })).rejects.toMatchObject({ code: "OWN_COMMISSION" }); await expect(paid(mine, 1, randomUUID(), who)).rejects.toMatchObject({ code: "OWN_COMMISSION" });
    await setSale(ws, boss(), { invoiceId: id, sellerId: s }); expect((await paid(s, 1000, randomUUID(), who)).created).toBe(true);
    for (const op of ["seller.save", "counts"]) expect(needed("/api/commission", "POST", op)).toBe("owner"); for (const op of ["sale.set", "paid", "paid.undo", "x"]) expect(needed("/api/commission", "POST", op)).toBe("manager");
  });
  it("keeps brands apart", async () => {
    const s = await seller(kemi), id = await doc(`user:${kemi}`); await pay(id, 1_000_000); const other = await seedWorkspace(owner, "Other"); expect(await balances(other)).toEqual([]); expect(await sellerSales(other, s)).toEqual([]);
    await expect(saveSeller(other, owner, { id: s, name: "x", rateBp: 1 })).rejects.toMatchObject({ status: 404 }); await expect(saveSeller(other, owner, { userId: kemi, name: "x", rateBp: 1 })).rejects.toMatchObject({ status: 404 }); await expect(setSale(other, boss(), { invoiceId: id, sellerId: null })).rejects.toMatchObject({ status: 404 });
    await expect(recordPayout(other, boss(), { id: randomUUID(), sellerId: s, currency: "NGN", amount: 1, paidOn: today() })).rejects.toMatchObject({ status: 404 });
  });
});

it("tells the owner once a month without names or amounts, and an agent only ever learns a count", async () => {
  const s = await seller(kemi, 500, "Kemi Private"); await pay(await doc(`user:${kemi}`), 1_000_000); expect([await commissionTick(), await commissionTick()]).toEqual([1, 0]); const n = await q<{ message: string }>(`SELECT message FROM notifications WHERE kind='commission'`); expect(n).toHaveLength(1); expect(n[0]!.message).not.toMatch(/Kemi|₦/);
  const r = JSON.stringify(await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "sales" }, "commission_overview", {})); expect(r).toContain('"peopleWaiting":1'); expect(r).not.toMatch(/Kemi|₦/); expect(s).toBeTruthy();
});
