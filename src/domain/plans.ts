import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { CURRENCIES, show } from "@/lib/minor";
import { stopped } from "@/messaging/auto-reply";
import { cancelDocIn, Content, insertDoc, lockInvoice, markSent, publicUrl, type Invoice } from "@/payments/invoices";
import { cardOf, chargeSaved, startPayment } from "@/payments/payments";
import { upsertContact } from "./customers";

/**
 * Plans for businesses that joined through a link. Each month or year is an ordinary invoice in the owner's own brand, so only money
 * that was really recorded there gives a business its time, once, and a full refund takes it back.
 * A card is charged automatically only when all of these are on: billing, "automatic payments", ALLOW_LIVE_CHARGES, and the payer's own consent.
 * Prices, discounts and complimentary use belong to the owner of this installation. No agent has a tool for any of this.
 */
export const AHEAD_DAYS = 5, CHARGE_TRIES = 3;
const DAY = 864e5;
export const FEATURES = { bulk: "Send one message to many customers", social: "Connect social accounts", domain: "Use your own web address" } as const;
export const LIMITS = { people: "People in the team", items: "Things you sell", invoices: "Invoices a month", sites: "Websites", storageMb: "Storage, MB" } as const;
export type Feature = keyof typeof FEATURES; export type Limit = keyof typeof LIMITS; export type Every = "month" | "year";
export type PlanRow = { id: string; name: string; description: string; price_month: string | null; price_year: string | null; currency: string; features: Feature[]; limits: Partial<Record<Limit, number>>; sort: number; archived_at: Date | null };

// ---- what the owner of this installation sets ------------------------------------------------------
type Billing = { workspace_id: string; is_on: boolean; trial_days: number; grace_days: number; autopay: boolean; default_plan_id: string | null };
export const getBilling = () => q1<Billing>(`SELECT workspace_id, is_on, trial_days, grace_days, autopay, default_plan_id FROM billing_settings`);
export const getPlans = (all = false) => q<PlanRow>(`SELECT * FROM plans WHERE $1 OR archived_at IS NULL ORDER BY archived_at NULLS FIRST, sort, COALESCE(price_month, price_year/12), name`, [all]);
const Price = z.number().int().min(100, "The price is too small").max(1e11).nullable();
export const PlanInput = z.object({ id: z.string().uuid().nullable().default(null), name: z.string().trim().min(1, "Give the plan a name").max(60), description: z.string().trim().max(200).default(""), priceMonth: Price, priceYear: Price, currency: z.enum(CURRENCIES),
  features: z.array(z.enum(Object.keys(FEATURES) as [Feature, ...Feature[]])).default([]), limits: z.partialRecord(z.enum(Object.keys(LIMITS) as [Limit, ...Limit[]]), z.number().int().min(1).max(10_000_000)).default({}) }).strict().refine((p) => p.priceMonth || p.priceYear, "Write a price for a month, a year or both");
/** Limits and features change for everyone on the plan. A new price is only for those who choose it from now on. */
export async function savePlan(userId: string, raw: unknown) {
  const p = PlanInput.parse(raw), v = [p.name, p.description, p.priceMonth, p.priceYear, p.currency, [...new Set(p.features)], JSON.stringify(p.limits)];
  const id = p.id ? (await q1<{ id: string }>(`UPDATE plans SET name=$1, description=$2, price_month=$3, price_year=$4, currency=$5, features=$6, limits=$7 WHERE id=$8 AND archived_at IS NULL RETURNING id`, [...v, p.id]))?.id
    : (await q1<{ id: string }>(`INSERT INTO plans(name, description, price_month, price_year, currency, features, limits, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,(SELECT count(*) FROM plans)) RETURNING id`, v))!.id;
  if (!id) throw notFound("Plan");
  await audit({ workspaceId: null, actor: `user:${userId}`, action: p.id ? "billing.plan_change" : "billing.plan_add", entityType: "plan", entityId: id, metadata: { name: p.name, month: p.priceMonth, year: p.priceYear, currency: p.currency } });
  return { id };
}
/** Nobody new can choose it. Businesses already on it keep it. */
export async function archivePlan(userId: string, id: string) {
  if ((await getBilling())?.default_plan_id === id) throw new AppError("DEFAULT_PLAN", "New businesses start on this plan. Choose another one for them first.", 409);
  if (!(await q1(`UPDATE plans SET archived_at=now() WHERE id=$1 AND archived_at IS NULL RETURNING id`, [id]))) throw notFound("Plan");
  await audit({ workspaceId: null, actor: `user:${userId}`, action: "billing.plan_remove", entityType: "plan", entityId: id });
}
export const BillingInput = z.object({ workspaceId: z.string().uuid(), on: z.boolean(), planId: z.string().uuid("Add a plan first"), trialDays: z.number().int().min(0).max(90), graceDays: z.number().int().min(0).max(60), autopay: z.boolean() }).strict();
/** The route is open only to the owner of this installation. */
export async function saveBilling(userId: string, raw: unknown) {
  const b = BillingInput.parse(raw);
  await tx(async (c) => {
    if (!(await q1(`SELECT 1 FROM workspaces WHERE id=$1 AND owner_id=$2`, [b.workspaceId, userId], c))) throw notFound("Workspace");
    if (!(await q1(`SELECT 1 FROM plans WHERE id=$1 AND archived_at IS NULL`, [b.planId], c))) throw notFound("Plan");
    const was = await q1<Billing>(`SELECT * FROM billing_settings FOR UPDATE`, [], c);
    await q(`INSERT INTO billing_settings(workspace_id, is_on, default_plan_id, trial_days, grace_days, autopay) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (only_one) DO UPDATE SET workspace_id=$1, is_on=$2, default_plan_id=$3, trial_days=$4, grace_days=$5, autopay=$6, updated_at=now()`, [b.workspaceId, b.on, b.planId, b.trialDays, b.graceDays, b.autopay], c);
    // Nobody finds that their free time ran out while billing was off.
    if (b.on && !was?.is_on) await q(`UPDATE subscriptions SET free_until=GREATEST(free_until, now() + make_interval(days => $1))`, [b.trialDays], c);
    await audit({ workspaceId: b.workspaceId, actor: `user:${userId}`, action: "billing.settings", metadata: { on: b.on, plan: b.planId, trialDays: b.trialDays, graceDays: b.graceDays, autopay: b.autopay } }, c);
  });
}
export const PromoInput = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,24}$/, "Use 4 to 24 letters and numbers, without spaces"), percent: z.number().int().min(1).max(90), payments: z.number().int().min(1).max(36), planId: z.string().uuid().nullable().default(null), every: z.enum(["month", "year"]).nullable().default(null), maxUses: z.number().int().min(1).max(100000).nullable().default(null), expiresAt: z.string().datetime({ offset: true }).nullable().default(null) }).strict();
export async function makePromo(userId: string, raw: unknown) {
  const p = PromoInput.parse(raw);
  const r = await q1<{ id: string }>(`INSERT INTO plan_promos(code, percent, payments, plan_id, every, max_uses, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (code) DO NOTHING RETURNING id`, [p.code, p.percent, p.payments, p.planId, p.every, p.maxUses, p.expiresAt]);
  if (!r) throw new AppError("CODE_USED", "This code already exists. Choose another one.", 409);
  await audit({ workspaceId: null, actor: `user:${userId}`, action: "billing.promo_add", entityType: "plan_promo", entityId: r.id, metadata: { percent: p.percent, payments: p.payments } });
  return r;
}
export async function stopPromo(userId: string, id: string) { if (!(await q1(`UPDATE plan_promos SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id`, [id]))) throw notFound("Code"); await audit({ workspaceId: null, actor: `user:${userId}`, action: "billing.promo_stop", entityType: "plan_promo", entityId: id }); }
export const listPromos = () => q<{ id: string; code: string; percent: number; payments: number; plan: string | null; every: Every | null; max_uses: number | null; expires_at: Date | null; open: boolean; uses: number }>(`SELECT p.*, l.name plan, p.revoked_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > now()) open, (SELECT count(*)::int FROM subscription_discounts d WHERE d.promo_id=p.id) uses FROM plan_promos p LEFT JOIN plans l ON l.id=p.plan_id ORDER BY p.created_at DESC LIMIT 100`);

// ---- one business's plan ---------------------------------------------------------------------------
type Sub = { workspace_id: string; plan_id: string; every: Every; price: string; currency: string; free_until: Date; cancelled_at: Date | null; told_for: Date | null; told_at: Date | null; comp_since: Date | null };
const joined = (workspaceId: string, c?: PoolClient) => q1(`SELECT 1 FROM workspace_setup WHERE workspace_id=$1 AND signup_link_id IS NOT NULL`, [workspaceId], c);
/** Starts the free time the first time billing meets a business. Locks the row, so two requests cannot make two invoices. */
async function lockSub(c: PoolClient, workspaceId: string, b: Billing) {
  await q(`INSERT INTO subscriptions(workspace_id, plan_id, every, price, currency, free_until) SELECT $1, id, CASE WHEN price_month IS NULL THEN 'year' ELSE 'month' END, COALESCE(price_month, price_year), currency, now() + make_interval(days => $3) FROM plans WHERE id=$2 ON CONFLICT DO NOTHING`, [workspaceId, b.default_plan_id, b.trial_days], c);
  return (await q1<Sub>(`SELECT * FROM subscriptions WHERE workspace_id=$1 FOR UPDATE`, [workspaceId], c))!;
}
type Open = { id: string; workspace_id: string; public_token: string; received: string; total: string; currency: string };
type Row = { until: Date; paid: boolean; invoice: Open | null };
/** Turns each paid invoice into time, once. It never starts before the money came, and never overlaps what was there before. */
async function settle(c: PoolClient, s: Sub): Promise<Row> {
  const end = async () => (await q1<{ at: Date | null }>(`SELECT max(p.ends_at) at FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND i.status='paid'`, [s.workspace_id], c))!.at;
  for (const p of await q<{ id: string; paid_at: Date }>(`SELECT p.id, COALESCE(i.paid_at, now()) paid_at FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND p.ends_at IS NULL AND i.status='paid' ORDER BY i.paid_at, p.created_at`, [s.workspace_id], c)) {
    const last = Math.max(+s.free_until, +((await end()) ?? 0));
    await q(`UPDATE subscription_periods SET starts_at=GREATEST($2::timestamptz,$3::timestamptz), ends_at=GREATEST($2::timestamptz,$3::timestamptz) + make_interval(months => months) WHERE id=$1 AND ends_at IS NULL`, [p.id, p.paid_at, new Date(last)], c);
    await audit({ workspaceId: s.workspace_id, actor: "system", action: "plan.paid", entityType: "workspace", entityId: s.workspace_id }, c);
  }
  const paidEnd = await end();
  return { until: new Date(Math.max(+s.free_until, +(paidEnd ?? 0))), paid: Boolean(paidEnd), invoice: await q1<Open>(`SELECT i.id, i.workspace_id, i.public_token, i.received, i.total, i.currency FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND i.status IN ('sent','part_paid') ORDER BY p.created_at DESC LIMIT 1`, [s.workspace_id], c) };
}
type Discount = { id: string; percent: number; left: number };
/** What is left of a discount follows from the invoices that carry it, so a cancelled invoice gives its turn back. */
const discountOf = (c: PoolClient, s: Sub) => q1<Discount>(`SELECT d.id, d.percent, d.payments - (SELECT count(*)::int FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.discount_id=d.id AND i.status<>'cancelled') left FROM subscription_discounts d WHERE d.workspace_id=$1 AND d.ended_at IS NULL AND (d.plan_id IS NULL OR d.plan_id=$2) AND (d.every IS NULL OR d.every=$3)`, [s.workspace_id, s.plan_id, s.every], c).then((d) => (d && d.left > 0 ? d : null));
const less = (price: number, d: Discount | null) => price - (d ? Math.round((price * d.percent) / 100) : 0);
type Consent = { id: string; plan_id: string; every: Every; max_amount: string; currency: string; account_id: string | null; card_ciphertext: string | null; card_email: string | null; card_brand: string | null; card_last4: string | null; card_ends: string | null };
const consentOf = (workspaceId: string, c?: PoolClient, lock = "") => q1<Consent>(`SELECT id, plan_id, every, max_amount, currency, account_id, card_ciphertext, card_email, card_brand, card_last4, to_char(card_ends,'YYYY-MM-DD') card_ends FROM autopay_consents WHERE workspace_id=$1 AND ended_at IS NULL ${lock}`, [workspaceId], c);

export type Plan = { state: "comp" | "free" | "active" | "due" | "ended"; planId: string; name: string; every: Every; price: number; next: number; currency: string; until: Date; stops: Date; graceDays: number; cancelled: boolean; payUrl: string | null; discount: { percent: number; left: number } | null; card: { brand: string; last4: string; waiting: boolean; most: number } | null; now: { name: string; features: Feature[]; limits: PlanRow["limits"] } };
/** Null when there is nothing to pay: billing is off, or this brand did not join through a link. */
export async function planOf(workspaceId: string): Promise<Plan | null> {
  const b = await getBilling(); if (!b?.is_on || !(await joined(workspaceId))) return null;
  return tx(async (c) => {
    const s = await lockSub(c, workspaceId, b), r = await settle(c, s), at = Date.now(), stops = new Date(+r.until + b.grace_days * DAY), d = await discountOf(c, s), k = await consentOf(workspaceId, c);
    const chosen = (await q1<PlanRow>(`SELECT * FROM plans WHERE id=$1`, [s.plan_id], c))!;
    // What was paid for counts until it ends. A different choice starts with the next payment.
    const has = s.comp_since ? null : await q1<PlanRow>(`SELECT l.* FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id JOIN plans l ON l.id=p.plan_id WHERE p.workspace_id=$1 AND i.status='paid' AND p.starts_at <= now() AND p.ends_at + make_interval(days => $2) > now() ORDER BY p.ends_at DESC LIMIT 1`, [workspaceId, b.grace_days], c), now = has ?? chosen;
    return { state: s.comp_since ? "comp" : at < +r.until ? (r.paid ? "active" : "free") : at < +stops ? "due" : "ended", planId: s.plan_id, name: chosen.name, every: s.every, price: Number(s.price), next: r.invoice ? Number(r.invoice.total) : less(Number(s.price), d), currency: s.currency, until: r.until, stops, graceDays: b.grace_days, cancelled: Boolean(s.cancelled_at), payUrl: r.invoice && !s.comp_since ? publicUrl(r.invoice as unknown as Invoice) : null,
      discount: d && { percent: d.percent, left: d.left }, card: k && { brand: k.card_brand ?? "", last4: k.card_last4 ?? "", waiting: !k.card_last4, most: Number(k.max_amount) }, now: { name: now.name, features: now.features, limits: now.limits } } satisfies Plan;
  });
}
/** One line on every page, only when there is something to decide. */
export function planNotice(p: Plan | null) {
  if (p?.state === "ended") return "Your plan has ended and new work is paused. Continue";
  if (p?.state === "due") return "Time to pay for the next part of your plan";
  return p && !p.cancelled && p.state === "free" && +p.until < Date.now() + 3 * DAY ? "Your free time ends soon. See your plan" : null;
}

async function makeInvoice(c: PoolClient, b: Billing, s: Sub, r: Row, actor: string) {
  const w = (await q1<{ name: string; email: string }>(`SELECT w.name, u.email FROM workspaces w JOIN users u ON u.id=w.owner_id WHERE w.id=$1`, [s.workspace_id], c))!, plan = (await q1<{ name: string }>(`SELECT name FROM plans WHERE id=$1`, [s.plan_id], c))!.name, d = await discountOf(c, s), price = Number(s.price);
  // Someone the owner already knows keeps the name the owner gave them.
  const known = await q1<{ id: string }>(`SELECT id FROM contacts WHERE workspace_id=$1 AND email=$2`, [b.workspace_id, w.email.toLowerCase()], c), contact = known ?? (await upsertContact(b.workspace_id, actor, { name: w.name, email: w.email }, "import", c)).contact;
  const due = new Date(Math.max(Date.now(), +r.until)).toISOString().slice(0, 10);
  const id = await insertDoc(c, b.workspace_id, actor, { kind: "invoice", contactId: contact.id, currency: s.currency, test: false, content: Content.parse({ items: [{ name: `${plan} plan for one ${s.every}, ${w.name}`.slice(0, 160), quantity: 1, unitPrice: price }], discount: price - less(price, d), dueOn: due }), sourceType: null, sourceId: null });
  const i = await markSent(c, b.workspace_id, actor, id);
  await q(`INSERT INTO subscription_periods(workspace_id, invoice_id, follows, plan_id, months, discount_id) VALUES ($1,$2,$3,$4,$5,$6)`, [s.workspace_id, id, r.until, s.plan_id, s.every === "year" ? 12 : 1, d?.id ?? null], c);
  return i;
}
/** Takes back an invoice nobody paid. Under the invoice's lock, so it cannot cross a charge that is just starting. */
async function dropInvoice(c: PoolClient, r: Row) {
  if (!r.invoice) return false;
  const i = await lockInvoice(c, r.invoice.workspace_id, r.invoice.id);
  if (Number(i.received) > 0) throw new AppError("PART_PAID", "Part of this invoice is already paid. Pay the rest, or ask us to refund it, first.", 409);
  if (await q1(`SELECT 1 FROM payments WHERE invoice_id=$1 AND auto AND status='pending'`, [i.id], c)) throw new AppError("AUTO_PENDING", "An automatic payment is being checked. Try again in a few minutes.", 409);
  await cancelDocIn(c, i.workspace_id, "system", i.id);
  return true;
}
async function withPlan<T>(workspaceId: string, fn: (c: PoolClient, b: Billing, s: Sub, r: Row) => Promise<T>) {
  const b = await getBilling(); if (!b?.is_on || !(await joined(workspaceId))) throw new AppError("NO_PLAN", "This business has nothing to pay", 409);
  return tx(async (c) => { const s = await lockSub(c, workspaceId, b); return fn(c, b, s, await settle(c, s)); });
}
const sub = async (c: PoolClient, workspaceId: string) => (await q1<Sub>(`SELECT * FROM subscriptions WHERE workspace_id=$1`, [workspaceId], c))!;
const endConsent = (c: PoolClient | undefined, workspaceId: string, why: string) => q1<{ id: string }>(`UPDATE autopay_consents SET ended_at=now(), end_reason=$2, card_ciphertext=NULL WHERE workspace_id=$1 AND ended_at IS NULL RETURNING id`, [workspaceId, why], c);

/** The person's own choice to pay for the next month or year. Pressing it again gives the same invoice. */
const nextInvoice = (workspaceId: string, userId: string, more?: (c: PoolClient, b: Billing, s: Sub) => Promise<void>) => withPlan(workspaceId, async (c, b, s, r) => {
  if (s.comp_since) throw new AppError("NO_PLAN", "Your plan is free. There is nothing to pay.", 409);
  if (!r.invoice && +r.until > Date.now() + (s.every === "year" ? 370 : 40) * DAY) throw new AppError("PAID_AHEAD", "You have already paid ahead", 409);
  await q(`UPDATE subscriptions SET cancelled_at=NULL WHERE workspace_id=$1`, [workspaceId], c);
  await more?.(c, b, s);
  if (r.invoice) return { url: publicUrl(r.invoice as unknown as Invoice), token: r.invoice.public_token };
  await audit({ workspaceId, actor: `user:${userId}`, action: "plan.invoice", entityType: "workspace", entityId: workspaceId }, c);
  const i = await makeInvoice(c, b, s, r, "system");
  return { url: publicUrl(i), token: i.public_token };
});
/** `agreed` is the exact text the person ticked. If what we would charge is no longer what they read, nothing starts. */
export async function payNext(workspaceId: string, userId: string, agreed: string | null = null) {
  if (!agreed) return { url: (await nextInvoice(workspaceId, userId)).url };
  let consent = "";
  const made = await nextInvoice(workspaceId, userId, async (c, b, s) => {
    if (!(await autopayOpen(b))) throw new AppError("NO_AUTOPAY", "Automatic payments are not available. You can pay without them.", 409);
    const wording = consentText({ price: Number(s.price), currency: s.currency, every: s.every, name: (await q1<{ name: string }>(`SELECT name FROM plans WHERE id=$1`, [s.plan_id], c))!.name });
    if (agreed !== wording) throw new AppError("TERMS_CHANGED", "The price or plan changed since you opened this page. Read it again and tick the box once more.", 409);
    await endConsent(c, workspaceId, "Replaced by a new agreement");
    consent = (await q1<{ id: string }>(`INSERT INTO autopay_consents(workspace_id, user_id, wording, max_amount, currency, every, plan_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [workspaceId, userId, wording, s.price, s.currency, s.every, s.plan_id], c))!.id;
    await audit({ workspaceId, actor: `user:${userId}`, action: "plan.autopay_agree", entityType: "autopay_consent", entityId: consent }, c);
  });
  try { return await startPayment(made.token, null, consent); }
  catch (e) { await endConsent(undefined, workspaceId, "The payment page did not open"); throw e; }
}
/** No new invoices and no automatic payment. Time that is already free or paid for stays, and nothing is deleted. */
export const cancelPlan = (workspaceId: string, userId: string) => withPlan(workspaceId, async (c, _b, s, r) => {
  await dropInvoice(c, r); await endConsent(c, workspaceId, "The plan was stopped");
  if (!s.cancelled_at) { await q(`UPDATE subscriptions SET cancelled_at=now() WHERE workspace_id=$1`, [workspaceId], c); await audit({ workspaceId, actor: `user:${userId}`, action: "plan.cancel", entityType: "workspace", entityId: workspaceId }, c); }
  return { ok: true };
});
async function setChoice(c: PoolClient, b: Billing, s: Sub, r: Row, planId: string, every: Every) {
  const p = await q1<PlanRow>(`SELECT * FROM plans WHERE id=$1 AND archived_at IS NULL`, [planId], c), price = every === "year" ? p?.price_year : p?.price_month;
  if (!p || !price) throw new AppError("NO_SUCH_PLAN", "This plan is not offered any more", 409);
  const had = await dropInvoice(c, r);
  await endConsent(c, s.workspace_id, "The plan changed"); // they agreed to another amount
  await q(`UPDATE subscriptions SET plan_id=$2, every=$3, price=$4, currency=$5 WHERE workspace_id=$1`, [s.workspace_id, planId, every, price, p.currency], c);
  if (had && !s.comp_since) await makeInvoice(c, b, await sub(c, s.workspace_id), r, "system");
}
export const ChoiceInput = z.object({ planId: z.string().uuid(), every: z.enum(["month", "year"]) }).strict();
/** The business's own choice. What it already paid for stays until it ends. */
export const choosePlan = (workspaceId: string, userId: string, raw: unknown) => { const x = ChoiceInput.parse(raw); return withPlan(workspaceId, async (c, b, s, r) => {
  if (s.plan_id === x.planId && s.every === x.every) return { ok: true };
  await setChoice(c, b, s, r, x.planId, x.every);
  await audit({ workspaceId, actor: `user:${userId}`, action: "plan.choose", entityType: "plan", entityId: x.planId, metadata: { every: x.every } }, c);
  return { ok: true };
}); };
async function giveDiscount(c: PoolClient, b: Billing, s: Sub, r: Row, d: { percent: number; payments: number; promo: string | null; planId: string | null; every: Every | null; by: string }) {
  await q(`UPDATE subscription_discounts SET ended_at=now() WHERE workspace_id=$1 AND ended_at IS NULL`, [s.workspace_id], c);
  await q(`INSERT INTO subscription_discounts(workspace_id, promo_id, percent, payments, plan_id, every, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [s.workspace_id, d.promo, d.percent, d.payments, d.planId, d.every, d.by], c);
  if (!s.comp_since && (await dropInvoice(c, r))) await makeInvoice(c, b, s, r, "system");
}
/** One use for each business. The code's row is locked, so the last place cannot be taken twice. */
export const usePromo = (workspaceId: string, userId: string, raw: string) => withPlan(workspaceId, async (c, b, s, r) => {
  const p = await q1<{ id: string; percent: number; payments: number; plan_id: string | null; every: Every | null; max_uses: number | null }>(`SELECT * FROM plan_promos WHERE code=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()) FOR UPDATE`, [raw.trim().toUpperCase()], c);
  if (!p || (p.max_uses && (await q1<{ n: number }>(`SELECT count(*)::int n FROM subscription_discounts WHERE promo_id=$1`, [p.id], c))!.n >= p.max_uses)) throw new AppError("BAD_CODE", "This code does not work", 422);
  if (await q1(`SELECT 1 FROM subscription_discounts WHERE workspace_id=$1 AND promo_id=$2`, [workspaceId, p.id], c)) throw new AppError("CODE_USED", "You already used this code", 409);
  if ((p.plan_id && p.plan_id !== s.plan_id) || (p.every && p.every !== s.every)) throw new AppError("OTHER_PLAN", `This code is for ${p.plan_id && p.plan_id !== s.plan_id ? "another plan" : p.every === "year" ? "paying by the year" : "paying by the month"}. Choose that first.`, 409);
  if (await discountOf(c, s)) throw new AppError("HAS_DISCOUNT", "You already have a discount. Use this code when it has ended.", 409);
  await giveDiscount(c, b, s, r, { percent: p.percent, payments: p.payments, promo: p.id, planId: p.plan_id, every: p.every, by: userId });
  await audit({ workspaceId, actor: `user:${userId}`, action: "plan.promo", entityType: "plan_promo", entityId: p.id }, c);
  return { percent: p.percent };
});

// ---- what the owner of this installation can do for one business -----------------------------------
/** A gift of time, for example to pilot businesses. */
export async function giveDays(userId: string, workspaceId: string, days: number) {
  const n = z.number().int().min(1).max(365).parse(days);
  return withPlan(workspaceId, async (c, _b, _s, r) => {
    const until = new Date(Math.max(+r.until, Date.now()) + n * DAY);
    await q(`UPDATE subscriptions SET free_until=$2 WHERE workspace_id=$1`, [workspaceId, until], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "plan.free_days", metadata: { days: n } }, c);
    return { until };
  });
}
export const DiscountInput = z.object({ percent: z.number().int().min(1).max(90), payments: z.number().int().min(1).max(36) }).strict();
export const setDiscount = (userId: string, workspaceId: string, raw: unknown) => { const d = DiscountInput.parse(raw); return withPlan(workspaceId, async (c, b, s, r) => {
  await giveDiscount(c, b, s, r, { ...d, promo: null, planId: null, every: null, by: userId });
  await audit({ workspaceId, actor: `user:${userId}`, action: "plan.discount", metadata: d }, c);
  return { ok: true };
}); };
/** Free, without invoices, until the owner ends it. Ending it always leaves some free days first. */
export const setComp = (userId: string, workspaceId: string, on: boolean, note: string | null = null) => withPlan(workspaceId, async (c, b, s, r) => {
  if (on === Boolean(s.comp_since)) return { ok: true };
  if (on) { await dropInvoice(c, r); await endConsent(c, workspaceId, "The plan became free"); }
  await q(`UPDATE subscriptions SET comp_since=CASE WHEN $2 THEN now() END, comp_note=$3, cancelled_at=NULL, free_until=CASE WHEN $2 THEN free_until ELSE GREATEST(free_until, now() + make_interval(days => $4)) END WHERE workspace_id=$1`, [workspaceId, on, note?.slice(0, 200) ?? null, Math.max(b.trial_days, 7)], c);
  await audit({ workspaceId, actor: `user:${userId}`, action: on ? "plan.complimentary" : "plan.complimentary_end" }, c);
  return { ok: true };
});
/** Moves a business to another plan at once, also for the time it already paid for. */
export const movePlan = (userId: string, workspaceId: string, raw: unknown) => { const x = ChoiceInput.parse(raw); return withPlan(workspaceId, async (c, b, s, r) => {
  if (s.plan_id !== x.planId || s.every !== x.every) await setChoice(c, b, s, r, x.planId, x.every);
  await q(`UPDATE subscription_periods SET plan_id=$2 WHERE workspace_id=$1 AND ends_at > now()`, [workspaceId, x.planId], c);
  await audit({ workspaceId, actor: `user:${userId}`, action: "plan.move", entityType: "plan", entityId: x.planId, metadata: { every: x.every } }, c);
  return { ok: true };
}); };
export async function listPlans() {
  const out: (Plan & { id: string; business: string })[] = [];
  for (const w of await q<{ id: string; business: string }>(`SELECT w.id, w.name business FROM workspace_setup s JOIN workspaces w ON w.id=s.workspace_id WHERE s.signup_link_id IS NOT NULL ORDER BY s.created_at DESC LIMIT 200`)) { const p = await planOf(w.id); if (p) out.push({ ...p, ...w }); }
  return out;
}

// ---- automatic payments ----------------------------------------------------------------------------
export const consentText = (p: { price: number; currency: string; every: Every; name: string }) => `I agree that ${show(p.price, p.currency)}, or less if I have a discount, is taken automatically every ${p.every} for the ${p.name} plan. It is taken from the card I use now, about one day before my time ends, until I stop it. I can stop it at any time on this page.`;
/** Every switch that must be on before the choice is even shown. */
export const autopayOpen = async (b: Billing | null) => Boolean(b?.is_on && b.autopay && env().ALLOW_LIVE_CHARGES && (await q1(`SELECT 1 FROM payment_accounts WHERE workspace_id=$1 AND mode='live' AND status='connected'`, [b.workspace_id])));
/** Works at once and always, whatever else is switched off. The card is erased; the record of the agreement stays. */
export async function stopAutopay(workspaceId: string, userId: string) {
  const r = await endConsent(undefined, workspaceId, "Stopped by the business");
  if (r) await audit({ workspaceId, actor: `user:${userId}`, action: "plan.autopay_stop", entityType: "autopay_consent", entityId: r.id });
  return { ok: true };
}
const tell = (workspaceId: string, message: string, paymentId?: string, severity: "info" | "warning" = "info") => notify({ workspaceId, severity, kind: "plan", message, entityType: paymentId ? "payment" : undefined, entityId: paymentId });
/** Saves the card of the payment this person made after agreeing, once Paystack has confirmed it. */
export async function attachCard(workspaceId: string) {
  const k = await consentOf(workspaceId); if (!k || k.card_ciphertext) return;
  const p = await q1<{ id: string }>(`SELECT id FROM payments WHERE consent_id=$1 AND NOT auto AND status='confirmed' LIMIT 1`, [k.id]);
  if (!p) { if (await q1(`SELECT 1 FROM autopay_consents WHERE id=$1 AND given_at < now() - interval '7 days'`, [k.id])) await endConsent(undefined, workspaceId, "The first payment was not finished"); return; }
  const card = await cardOf(p.id);
  if (!card) { if (await endConsent(undefined, workspaceId, "This way of paying cannot be used again")) await tell(workspaceId, "You paid, but this card or bank cannot be charged automatically. We will show you the next invoice under Plan instead."); return; }
  await q(`UPDATE autopay_consents SET account_id=$2, card_ciphertext=$3, card_email=$4, card_brand=$5, card_last4=$6, card_ends=$7 WHERE id=$1 AND ended_at IS NULL`, [k.id, card.accountId, encryptSecret(card.code, `autopay:${k.id}`).ciphertext, card.email, card.brand, card.last4, card.ends]);
}
/** Charges at most once an hour's run, only after a notice of at least a day, and never while anything about the invoice is unclear. */
async function autopay(workspaceId: string, b: Billing) {
  await attachCard(workspaceId);
  // Says how each automatic payment ended, once, also when the answer came later.
  for (const p of await q<{ id: string; status: string; expected: string; currency: string; last4: string | null }>(`SELECT p.id, p.status, p.expected, p.currency, k.card_last4 last4 FROM payments p JOIN subscription_periods s ON s.invoice_id=p.invoice_id LEFT JOIN autopay_consents k ON k.id=p.consent_id WHERE s.workspace_id=$1 AND p.auto AND p.status IN ('confirmed','failed','abandoned') AND p.created_at > now() - interval '10 days' AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.workspace_id=$1 AND n.kind='plan' AND n.entity_id=p.id::text)`, [workspaceId]))
    await tell(workspaceId, p.status === "confirmed" ? `${show(p.expected, p.currency)} was taken from your card ending ${p.last4 ?? ""} for your plan. Thank you.` : `Your card ending ${p.last4 ?? ""} was not charged: the bank refused it. You can pay under Plan.`, p.id, p.status === "confirmed" ? "info" : "warning");
  const plan = await planOf(workspaceId), k = await consentOf(workspaceId);
  if (!plan || !k?.card_ciphertext || !k.account_id || !(await autopayOpen(b)) || (await stopped())) return false;
  if (k.card_ends && k.card_ends < new Date().toISOString().slice(0, 10)) { if (await endConsent(undefined, workspaceId, "The card expired")) await tell(workspaceId, `Your card ending ${k.card_last4} has expired, so automatic payment is off. You can pay under Plan.`, undefined, "warning"); return false; }
  if (plan.cancelled || !plan.payUrl || !["active", "free", "due"].includes(plan.state) || Date.now() < +plan.until - DAY) return false;
  const i = (await q1<{ id: string; workspace_id: string }>(`SELECT i.id, i.workspace_id FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id JOIN subscriptions s ON s.workspace_id=p.workspace_id WHERE p.workspace_id=$1 AND i.status IN ('sent','part_paid') AND s.told_at < now() - interval '1 day' ORDER BY p.created_at DESC LIMIT 1`, [workspaceId])); if (!i) return false;
  const tries = (await q1<{ n: number; last: Date | null }>(`SELECT count(*)::int n, max(created_at) last FROM payments WHERE invoice_id=$1 AND auto AND status IN ('failed','abandoned')`, [i.id]))!;
  if (tries.n >= CHARGE_TRIES) { if (await endConsent(undefined, workspaceId, "The card was refused three times")) await tell(workspaceId, "Your card was refused three times, so automatic payment is off. You can pay under Plan.", undefined, "warning"); return false; }
  if (tries.last && +tries.last > Date.now() - DAY) return false;
  // Asked again under the invoice's lock: the person may have stopped it a moment ago.
  const result = await chargeSaved(i.workspace_id, i.id, k.id, async (c) => {
    const now = await consentOf(workspaceId, c, "FOR SHARE"), s = await sub(c, workspaceId), on = await q1<Billing>(`SELECT * FROM billing_settings`, [], c);
    if (!now || now.id !== k.id || !now.card_ciphertext || !now.account_id || s.cancelled_at || s.comp_since || now.plan_id !== s.plan_id || now.every !== s.every || !on?.is_on || !on.autopay || (await stopped(c))) return null;
    return { accountId: now.account_id, code: decryptSecret(now.card_ciphertext, `autopay:${now.id}`), email: now.card_email!, max: Number(now.max_amount), currency: now.currency };
  });
  if (result === "confirmed") await planOf(workspaceId); // the time is added now, not when somebody next looks
  return result === "confirmed";
}

/** Hourly: prepares the next invoice a few days ahead and says so once, inside Torch. Then the automatic payments people agreed to. */
export async function plansTick() {
  const b = await getBilling(); if (!b?.is_on) return 0;
  let n = 0;
  for (const w of await q<{ id: string; timezone: string }>(`SELECT s.workspace_id id, w.timezone FROM workspace_setup s JOIN workspaces w ON w.id=s.workspace_id WHERE s.signup_link_id IS NOT NULL AND w.status='ACTIVE'`)) {
    try {
      await tx(async (c) => {
        const s = await lockSub(c, w.id, b), r = await settle(c, s), soon = +r.until < Date.now() + AHEAD_DAYS * DAY;
        if (!soon || s.cancelled_at || s.comp_since) return;
        // One invoice for each end of cover: if the owner cancelled it, it does not come back by itself.
        if (r.paid && !r.invoice && !(await q1(`SELECT 1 FROM subscription_periods WHERE workspace_id=$1 AND follows=$2`, [w.id, r.until], c))) { r.invoice = (await makeInvoice(c, b, s, r, "system")) as unknown as Open; n++; }
        if (s.told_for && +s.told_for === +r.until) return;
        await q(`UPDATE subscriptions SET told_for=$2, told_at=now() WHERE workspace_id=$1`, [w.id, r.until], c);
        const k = await consentOf(w.id, c), auto = k?.card_ciphertext && r.invoice && Number(r.invoice.total) <= Number(k.max_amount) && (await autopayOpen(b));
        await notify({ workspaceId: w.id, severity: "info", kind: "plan", message: auto ? `${show(r.invoice!.total, r.invoice!.currency)} will be taken from your card ending ${k.card_last4} around ${new Date(+r.until - DAY).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: w.timezone })}. You can stop this under Plan.` : r.paid ? `Your next ${s.every} of Torch is ready to pay under Plan. Nothing is taken automatically.` : "Your free time in Torch ends soon. See Plan to continue. Your information stays yours either way." }, c);
      });
      await autopay(w.id, b);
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
  { path: at("plan") }, { path: at("mine") }, { path: at("career") }, { path: at("glance") }, { path: at("network") }, { path: at("help") }, { path: at("privacy") }, { path: at("work") }, { path: at(`workspaces/${id}`) }, { path: at("notifications/read") }, { path: at("payments/account") }, { path: at("messaging/auto-replies") }, { path: at(`crm/contacts/${id}`) },
  { path: at(`.+/(cancel|pause|stop|disconnect|revoke|reconcile)`) },
  { path: at("payments"), ops: ["doc.cancel", "doc.dispute", "remind", "payment.record", "payment.refund", "payment.void", "payment.check", "payment.review", "promise.decide", "expense.add", "expense.remove", "bill.pay", "bill.remove", "bill.stop", "settings"] },
  { path: at("promote"), ops: ["pause", "end", "ad.off", "typed", "placed", "remove", "sync", "audience.remove"] },
  { path: at("listen"), ops: ["mission.state", "mission.remove", "signal.gone", "card.person", "mission.notices", "test.end", "spent.add", "spent.remove", "measure.stop", "measure.remove", "draft.posted", "draft.missing"] }, { path: at("payroll"), ops: ["paid", "paid.undo", "slip.cancel", "item.stop", "advance.undo"] }, { path: at("commission"), ops: ["paid", "paid.undo", "team.stop", "goal.stop"] },
  { path: at("sales"), ops: ["want.close", "booking.status"] },
  { path: at("orders"), ops: ["confirm", "progress", "step", "plan", "out", "tell", "cancel"] },
  { path: at("messaging"), ops: ["channel.action", "campaign.pause", "campaign.cancel", "sequence.status", "inbox.reply", "inbox.handover", "inbox.status", "ticket.create", "ticket.update"] },
];
export const worksAfterPlan = (path: string, method: string, op?: unknown) => method === "DELETE" || STILL.some((s) => s.path.test(path) && (!s.ops || s.ops.includes(String(op))));
export async function assertPlan(workspaceId: string, path: string, method: string, readOp: () => Promise<unknown>) {
  if ((await planOf(workspaceId))?.state !== "ended" || worksAfterPlan(path, method, await readOp())) return;
  throw new AppError("PLAN_ENDED", "Your plan has ended, so new work is paused. You can still see everything, finish open orders and record payments. Open Plan to continue.", 402);
}
