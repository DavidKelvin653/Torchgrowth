import { beforeEach, describe, expect, it } from "vitest";
import { q } from "@/lib/db";
import { INSTALLATION, needed } from "@/lib/roles";
import { createAccount, makeSignupLink } from "@/domain/signup";
import { assertPlan, cancelPlan, getBilling, giveDays, listPlans, payNext, planNotice, planOf, plansTick, saveBilling, savePlan, worksAfterPlan } from "@/domain/plans";
import { publicDoc } from "@/payments/invoices";
import { recordManual, recordManualRefund } from "@/payments/payments";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, home: string, w: string, u: string;
const plan = (over: object = {}) => ({ name: "Starter", priceMonth: 500_000, priceYear: null, currency: "NGN", features: ["bulk", "social", "domain"], ...over });
const billing = async ({ price = 500_000, ...over }: { price?: number; on?: boolean; trialDays?: number; graceDays?: number } = {}) => { const id = (await getBilling())?.default_plan_id ?? null; await saveBilling(owner, { workspaceId: home, on: true, planId: (await savePlan(owner, plan({ id, priceMonth: price }))).id, trialDays: 14, graceDays: 7, autopay: false, ...over }); };
const days = (d: Date) => Math.round((+d - Date.now()) / 864e5);
const shift = async (n: number) => { await q(`UPDATE subscriptions SET free_until=free_until - make_interval(days => $1)`, [n]); await q(`UPDATE subscription_periods SET starts_at=starts_at - make_interval(days => $1), ends_at=ends_at - make_interval(days => $1), follows=follows - make_interval(days => $1)`, [n]); };
const invoices = () => q<{ id: string; status: string; total: string }>(`SELECT id, status, total FROM invoices WHERE workspace_id=$1 ORDER BY created_at`, [home]);
let n = 0;
const pay = async (id: string, amount = 500_000) => recordManual(home, { id: owner, name: "Owner" }, { invoiceId: id, amount, source: "transfer", paidAt: new Date().toISOString(), key: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` });
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); home = await seedWorkspace(owner, "Torch home", "Africa/Lagos");
  const token = (await makeSignupLink(owner, { accounts: 5, days: 14, note: null })).url.split("/").pop()!;
  ({ workspaceId: w, userId: u } = await createAccount({ token, business: "Kemi Styles", kind: "shop", email: "kemi@shop.test", password: "blue lace garden", timezone: "Africa/Lagos" }));
});

describe("the monthly plan", () => {
  it("asks nobody for money until the owner switches it on, and never the owner's own brands", async () => {
    expect(await planOf(w)).toBeNull(); expect(await plansTick()).toBe(0); await expect(payNext(w, u)).rejects.toThrow(/nothing to pay/);
    await billing(); expect(await planOf(home)).toBeNull(); const p = (await planOf(w))!; expect(p).toMatchObject({ state: "free", price: 500_000, payUrl: null }); expect(days(p.until)).toBe(14);
    await billing({ on: false }); expect(await planOf(w)).toBeNull(); expect(await invoices()).toHaveLength(0);
  });
  it("gives a month only for a fully paid invoice, after the free time, and takes it back with a refund", async () => {
    await billing(); const [a, b] = await Promise.all([payNext(w, u), payNext(w, u)]); expect(a.url).toBe(b.url);
    const [i] = await invoices(); expect(i).toMatchObject({ status: "sent", total: "500000" }); expect(await publicDoc(a.url!.split("/").pop()!)).toMatchObject({ brand: "Torch home", customer: "Kemi Styles" });
    await pay(i!.id, 200_000); expect(days((await planOf(w))!.until)).toBe(14); await expect(cancelPlan(w, u)).rejects.toThrow(/Part of this invoice/);
    await pay(i!.id, 300_000); const p = (await planOf(w))!; expect(p).toMatchObject({ state: "active", payUrl: null }); expect(days(p.until)).toBeGreaterThanOrEqual(42); expect(+(await planOf(w))!.until).toBe(+p.until);
    const pays = await q<{ id: string; amount: number }>(`SELECT id, amount::int amount FROM payments WHERE workspace_id=$1`, [home]); for (const x of pays) await recordManualRefund(home, owner, x.id, x.amount); expect(days((await planOf(w))!.until)).toBe(14);
  });
  it("prepares the next invoice once, tells once, and starts a late month on the day it was paid", async () => {
    await billing({ trialDays: 0 }); await payNext(w, u); await pay((await invoices())[0]!.id); await plansTick(); expect(await invoices()).toHaveLength(1);
    await shift(27); expect(await plansTick()).toBe(1); expect(await plansTick()).toBe(0); expect(await invoices()).toHaveLength(2); expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND kind='plan'`, [w])).toHaveLength(1);
    await shift(5); const due = (await planOf(w))!; expect(due.state).toBe("due"); expect(planNotice(due)).toMatch(/Time to pay/); await shift(10); expect((await planOf(w))!.state).toBe("ended");
    await pay((await invoices())[1]!.id); const p = (await planOf(w))!; expect(p.state).toBe("active"); expect(days(p.until)).toBeGreaterThanOrEqual(28); expect(await q(`SELECT 1 FROM outbound_messages`)).toHaveLength(0);
  });
  it("stops without an argument: no more invoices, and the time left stays", async () => {
    await billing({ trialDays: 3 }); await payNext(w, u); await cancelPlan(w, u); await cancelPlan(w, u); expect((await invoices())[0]!.status).toBe("cancelled"); expect(await planOf(w)).toMatchObject({ state: "free", cancelled: true, payUrl: null }); await plansTick(); expect(await invoices()).toHaveLength(1);
    await payNext(w, u); expect(await planOf(w)).toMatchObject({ cancelled: false }); expect(await invoices()).toHaveLength(2);
  });
  it("keeps the price a business was shown, and lets the owner give free time", async () => {
    await billing(); await planOf(w); await billing({ price: 900_000 }); expect((await planOf(w))!.price).toBe(500_000);
    await giveDays(owner, w, 30); expect(days((await planOf(w))!.until)).toBe(44); expect(await listPlans()).toMatchObject([{ business: "Kemi Styles", state: "free" }]);
    await billing({ on: false }); await shift(60); await billing(); expect(days((await planOf(w))!.until)).toBe(14); // time that passed while billing was off is not held against them
    await expect(saveBilling(owner, { workspaceId: w, on: true, planId: (await getBilling())!.default_plan_id, trialDays: 1, graceDays: 7, autopay: false })).rejects.toThrow(/not found/i);
  });
  it("pauses new work after the grace days, and nothing a customer is waiting for", async () => {
    await billing({ trialDays: 0 }); await planOf(w); const go = (path: string, op?: string, m = "POST") => assertPlan(w, path, m, async () => op); await shift(6); await go("/api/orders", "create"); await shift(2);
    for (const [p, op] of [["/api/orders", "create"], ["/api/payments", "doc.create"], ["/api/posts"], ["/api/setup", "items"], ["/api/messaging", "campaign.approve"], ["/api/something-new"]] as const) await expect(go(p, op), p).rejects.toThrow(/plan has ended/);
    for (const [p, op] of [["/api/plan", "pay"], ["/api/payments", "payment.record"], ["/api/orders", "progress"], ["/api/messaging", "inbox.reply"], ["/api/messaging", "campaign.pause"], ["/api/campaigns/x/pause"], [`/api/workspaces/${w}`]] as const) await go(p, op);
    await go("/api/posts/x", undefined, "DELETE"); await assertPlan(home, "/api/orders", "POST", async () => "create"); expect(worksAfterPlan("/api/orders", "POST", "sell")).toBe(false);
    await payNext(w, u); await pay((await invoices())[0]!.id); await go("/api/orders", "create");
  });
  it("is for the right people only", () => { expect(needed("/api/plan", "POST", "cancel")).toBe("owner"); expect(INSTALLATION.some((r) => r.test("/api/plans"))).toBe(true); });
});
