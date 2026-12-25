import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { CURRENCIES } from "@/lib/minor";
import { cancelDocIn, Content, insertDoc, markSent, publicUrl, type Invoice } from "@/payments/invoices";
import { upsertContact } from "./customers";

/**
 * The monthly plan. Each month is an ordinary invoice in the owner's own brand, so only money that was really recorded there
 * (by Paystack or by the owner) gives a business its month, and a refund takes it back. Nothing is charged automatically.
 */
export const GRACE_DAYS = 7, AHEAD_DAYS = 5;
const DAY = 864e5;
type Billing = { workspace_id: string; is_on: boolean; price: string; currency: string; trial_days: number };
export const getBilling = () => q1<Billing>(`SELECT workspace_id, is_on, price, currency, trial_days FROM billing_settings`);
export const BillingInput = z.object({ workspaceId: z.string().uuid(), on: z.boolean(), price: z.number().int().min(100).max(1e11), currency: z.enum(CURRENCIES), trialDays: z.number().int().min(0).max(90) }).strict();
/** The route is open only to the owner of this installation. */
export async function saveBilling(userId: string, raw: unknown) {
  const b = BillingInput.parse(raw);
  await tx(async (c) => {
    if (!(await q1(`SELECT 1 FROM workspaces WHERE id=$1 AND owner_id=$2`, [b.workspaceId, userId], c))) throw notFound("Workspace");
    const was = await q1<Billing>(`SELECT * FROM billing_settings FOR UPDATE`, [], c);
    await q(`INSERT INTO billing_settings(workspace_id, is_on, price, currency, trial_days) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (only_one) DO UPDATE SET workspace_id=$1, is_on=$2, price=$3, currency=$4, trial_days=$5, updated_at=now()`, [b.workspaceId, b.on, b.price, b.currency, b.trialDays], c);
    // Nobody finds that their free time ran out while billing was off.
    if (b.on && !was?.is_on) await q(`UPDATE subscriptions SET free_until=GREATEST(free_until, now() + make_interval(days => $1))`, [b.trialDays], c);
    await audit({ workspaceId: b.workspaceId, actor: `user:${userId}`, action: "billing.settings", metadata: { on: b.on, price: b.price, currency: b.currency, trialDays: b.trialDays } }, c);
  });
}

type Sub = { workspace_id: string; price: string; currency: string; free_until: Date; cancelled_at: Date | null; told_for: Date | null };
const joined = (workspaceId: string, c?: PoolClient) => q1(`SELECT 1 FROM workspace_setup WHERE workspace_id=$1 AND signup_link_id IS NOT NULL`, [workspaceId], c);
/** Starts the free time the first time billing meets a business. Locks the row, so two requests cannot make two invoices. */
async function lockSub(c: PoolClient, workspaceId: string, b: Billing) {
  await q(`INSERT INTO subscriptions(workspace_id, price, currency, free_until) VALUES ($1,$2,$3,now() + make_interval(days => $4)) ON CONFLICT DO NOTHING`, [workspaceId, b.price, b.currency, b.trial_days], c);
  return (await q1<Sub>(`SELECT * FROM subscriptions WHERE workspace_id=$1 FOR UPDATE`, [workspaceId], c))!;
}
type Row = { until: Date; paid: boolean; invoice: { id: string; workspace_id: string; public_token: string; received: string } | null };
/** Turns paid invoices into months. A month never starts before the money came, and never overlaps the one before. */
async function settle(c: PoolClient, s: Sub): Promise<Row> {
  const end = async () => (await q1<{ at: Date | null }>(`SELECT max(p.ends_at) at FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND i.status='paid'`, [s.workspace_id], c))!.at;
  for (const p of await q<{ id: string; paid_at: Date }>(`SELECT p.id, COALESCE(i.paid_at, now()) paid_at FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND p.ends_at IS NULL AND i.status='paid' ORDER BY i.paid_at, p.created_at`, [s.workspace_id], c)) {
    const last = Math.max(+s.free_until, +((await end()) ?? 0));
    await q(`UPDATE subscription_periods SET starts_at=GREATEST($2::timestamptz,$3::timestamptz), ends_at=GREATEST($2::timestamptz,$3::timestamptz) + interval '1 month' WHERE id=$1`, [p.id, p.paid_at, new Date(last)], c);
    await audit({ workspaceId: s.workspace_id, actor: "system", action: "plan.month_paid", entityType: "workspace", entityId: s.workspace_id }, c);
  }
  const paidEnd = await end();
  return { until: new Date(Math.max(+s.free_until, +(paidEnd ?? 0))), paid: Boolean(paidEnd), invoice: await q1(`SELECT i.id, i.workspace_id, i.public_token, i.received FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND i.status IN ('sent','part_paid') ORDER BY p.created_at DESC LIMIT 1`, [s.workspace_id], c) };
}
export type Plan = { state: "free" | "active" | "due" | "ended"; price: number; currency: string; until: Date; stops: Date; cancelled: boolean; payUrl: string | null };
/** Null when there is nothing to pay: billing is off, or this brand did not join through a link. */
export async function planOf(workspaceId: string): Promise<Plan | null> {
  const b = await getBilling(); if (!b?.is_on || !(await joined(workspaceId))) return null;
  return tx(async (c) => {
    const s = await lockSub(c, workspaceId, b), r = await settle(c, s), now = Date.now(), stops = new Date(+r.until + GRACE_DAYS * DAY);
    return { state: now < +r.until ? (r.paid ? "active" : "free") : now < +stops ? "due" : "ended", price: Number(s.price), currency: s.currency, until: r.until, stops, cancelled: Boolean(s.cancelled_at), payUrl: r.invoice ? publicUrl(r.invoice as Invoice) : null };
  });
}

/** One line on every page, only when there is something to decide. */
export function planNotice(p: Plan | null) {
  if (p?.state === "ended") return "Your plan has ended and new work is paused. Continue";
  if (p?.state === "due") return "Time to pay for the next month of Torch";
  return p && !p.cancelled && p.state === "free" && +p.until < Date.now() + 3 * DAY ? "Your free time ends soon. See your plan" : null;
}

async function makeInvoice(c: PoolClient, b: Billing, s: Sub, r: Row, actor: string) {
  const w = (await q1<{ name: string; email: string }>(`SELECT w.name, u.email FROM workspaces w JOIN users u ON u.id=w.owner_id WHERE w.id=$1`, [s.workspace_id], c))!;
  // Someone the owner already knows keeps the name the owner gave them.
  const known = await q1<{ id: string }>(`SELECT id FROM contacts WHERE workspace_id=$1 AND email=$2`, [b.workspace_id, w.email.toLowerCase()], c), contact = known ?? (await upsertContact(b.workspace_id, actor, { name: w.name, email: w.email }, "import", c)).contact;
  const due = new Date(Math.max(Date.now(), +r.until)).toISOString().slice(0, 10);
  const id = await insertDoc(c, b.workspace_id, actor, { kind: "invoice", contactId: contact.id, currency: s.currency, test: false, content: Content.parse({ items: [{ name: `Torch Growth for one month, ${w.name}`.slice(0, 160), quantity: 1, unitPrice: Number(s.price) }], dueOn: due }), sourceType: null, sourceId: null });
  const i = await markSent(c, b.workspace_id, actor, id);
  await q(`INSERT INTO subscription_periods(workspace_id, invoice_id, follows) VALUES ($1,$2,$3)`, [s.workspace_id, id, r.until], c);
  return publicUrl(i);
}
async function withPlan<T>(workspaceId: string, fn: (c: PoolClient, b: Billing, s: Sub, r: Row) => Promise<T>) {
  const b = await getBilling(); if (!b?.is_on || !(await joined(workspaceId))) throw new AppError("NO_PLAN", "This business has nothing to pay", 409);
  return tx(async (c) => { const s = await lockSub(c, workspaceId, b); return fn(c, b, s, await settle(c, s)); });
}
/** The person's own choice to pay for the next month. Pressing it again gives the same invoice. */
export const payNext = (workspaceId: string, userId: string) => withPlan(workspaceId, async (c, b, s, r) => {
  await q(`UPDATE subscriptions SET cancelled_at=NULL WHERE workspace_id=$1`, [workspaceId], c);
  if (r.invoice) return { url: publicUrl(r.invoice as Invoice) };
  if (+r.until > Date.now() + 40 * DAY) throw new AppError("PAID_AHEAD", "You have already paid ahead", 409);
  await audit({ workspaceId, actor: `user:${userId}`, action: "plan.invoice", entityType: "workspace", entityId: workspaceId }, c);
  return { url: await makeInvoice(c, b, s, r, "system") };
});
/** No new invoices. Time that is already free or paid for stays, and nothing is deleted. */
export const cancelPlan = (workspaceId: string, userId: string) => withPlan(workspaceId, async (c, _b, s, r) => {
  if (r.invoice && Number(r.invoice.received) > 0) throw new AppError("PART_PAID", "Part of this month is already paid. Pay the rest, or ask us to refund it, before you cancel.", 409);
  if (r.invoice) await cancelDocIn(c, r.invoice.workspace_id, "system", r.invoice.id);
  if (!s.cancelled_at) { await q(`UPDATE subscriptions SET cancelled_at=now() WHERE workspace_id=$1`, [workspaceId], c); await audit({ workspaceId, actor: `user:${userId}`, action: "plan.cancel", entityType: "workspace", entityId: workspaceId }, c); }
  return { ok: true };
});
/** A gift of time from the owner of this installation, for example to pilot businesses. */
export async function giveDays(userId: string, workspaceId: string, days: number) {
  const n = z.number().int().min(1).max(365).parse(days);
  return withPlan(workspaceId, async (c, _b, _s, r) => {
    const until = new Date(Math.max(+r.until, Date.now()) + n * DAY);
    await q(`UPDATE subscriptions SET free_until=$2 WHERE workspace_id=$1`, [workspaceId, until], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "plan.free_days", metadata: { days: n } }, c);
    return { until };
  });
}
export async function listPlans() {
  const out: (Plan & { id: string; name: string })[] = [];
  for (const w of await q<{ id: string; name: string }>(`SELECT w.id, w.name FROM workspace_setup s JOIN workspaces w ON w.id=s.workspace_id WHERE s.signup_link_id IS NOT NULL ORDER BY s.created_at DESC LIMIT 200`)) { const p = await planOf(w.id); if (p) out.push({ ...p, ...w }); }
  return out;
}

/** Hourly: prepares the next invoice a few days ahead and says so once, inside Torch. It never takes money. */
export async function plansTick() {
  const b = await getBilling(); if (!b?.is_on) return 0;
  let n = 0;
  for (const w of await q<{ id: string }>(`SELECT s.workspace_id id FROM workspace_setup s JOIN workspaces w ON w.id=s.workspace_id WHERE s.signup_link_id IS NOT NULL AND w.status='ACTIVE'`)) {
    try {
      await tx(async (c) => {
        const s = await lockSub(c, w.id, b), r = await settle(c, s), soon = +r.until < Date.now() + AHEAD_DAYS * DAY;
        if (!soon || s.cancelled_at) return;
        // One invoice for each end of cover: if the owner cancelled it, it does not come back by itself.
        if (r.paid && !r.invoice && !(await q1(`SELECT 1 FROM subscription_periods WHERE workspace_id=$1 AND follows=$2`, [w.id, r.until], c))) { await makeInvoice(c, b, s, r, "system"); n++; }
        if (s.told_for && +s.told_for === +r.until) return;
        await q(`UPDATE subscriptions SET told_for=$2 WHERE workspace_id=$1`, [w.id, r.until], c);
        await notify({ workspaceId: w.id, severity: "info", kind: "plan", message: r.paid ? "Your next month of Torch is ready to pay under Plan. Nothing is taken automatically." : "Your free time in Torch ends soon. See Plan to continue. Your information stays yours either way." }, c);
      });
    } catch (e) { log("warn", "plan check failed", { workspaceId: w.id, err: (e as Error).message }); }
  }
  return n;
}

// ---- after the plan ends ---------------------------------------------------------------------------
const at = (p: string) => new RegExp(`^/api/${p}$`), id = "[^/]+";
/**
 * New work stops; nothing already promised to a customer does. Reading, exporting, recording money, finishing orders, answering
 * customers, turning things off and deleting always work. Messages and payments that come in are never affected.
 */
const STILL: { path: RegExp; ops?: string[] }[] = [
  { path: at("plan") }, { path: at(`workspaces/${id}`) }, { path: at("notifications/read") }, { path: at("payments/account") }, { path: at("messaging/auto-replies") }, { path: at(`crm/contacts/${id}`) },
  { path: at(`.+/(cancel|pause|stop|disconnect|revoke|reconcile)`) },
  { path: at("payments"), ops: ["doc.cancel", "doc.dispute", "remind", "payment.record", "payment.refund", "payment.void", "payment.check", "payment.review", "promise.decide", "expense.add", "expense.remove", "settings"] },
  { path: at("orders"), ops: ["confirm", "progress", "step", "plan", "out", "tell", "cancel"] },
  { path: at("messaging"), ops: ["channel.action", "campaign.pause", "campaign.cancel", "sequence.status", "inbox.reply", "inbox.handover", "inbox.status", "ticket.create", "ticket.update"] },
];
export const worksAfterPlan = (path: string, method: string, op?: unknown) => method === "DELETE" || STILL.some((s) => s.path.test(path) && (!s.ops || s.ops.includes(String(op))));
export async function assertPlan(workspaceId: string, path: string, method: string, readOp: () => Promise<unknown>) {
  if ((await planOf(workspaceId))?.state !== "ended" || worksAfterPlan(path, method, await readOp())) return;
  throw new AppError("PLAN_ENDED", "Your plan has ended, so new work is paused. You can still see everything, finish open orders and record payments. Open Plan to continue.", 402);
}
