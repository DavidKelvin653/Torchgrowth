import type { PoolClient } from "pg";
import { z } from "zod";
import { audit, notify } from "@/lib/audit";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { CURRENCIES, show } from "@/lib/minor";
import type { Role } from "@/lib/roles";
import { listTeam } from "@/domain/team";
import { lockInvoice, type Invoice } from "./invoices";

/**
 * What sellers earned. Rules:
 *  - Only confirmed money counts, less refunds, and never tax or delivery. By default a sale counts when all of it is paid.
 *  - The percentage and the moment it counts are copied to the sale with its first money, so later changes never touch old sales.
 *  - Nothing here pays anybody. A person writes down what they paid. No agent can change any of it.
 */
export type Counts = "full" | "each";
export type Seller = { id: string; user_id: string | null; name: string; rate_bp: number; active: boolean };
export type Sale = { invoice_id: string; seller_id: string | null; number: string; customer: string | null; status: string; currency: string; goods: string; rate_bp: number; counts: Counts; earned: string; coming: string; last_paid: Date | null };
type Who = { id: string; role: Role };
const TODAY = `(now() AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date`;

/** One line per sale with a seller. `coming` is what is added when the customer pays the rest. */
const LINES = `SELECT x.*, CASE WHEN x.status IN ('sent','part_paid') THEN floor(x.goods * x.rate_bp / 10000)::bigint - x.earned ELSE 0 END coming FROM (
  SELECT s.invoice_id, s.seller_id, s.rate_bp, s.counts, i.number, i.status, i.currency, i.sent_at, c.name customer, g.goods::bigint goods, (SELECT max(p.paid_at) FROM payments p WHERE p.invoice_id=i.id AND p.status='confirmed') last_paid,
    CASE WHEN i.total > 0 AND (i.status IN ('paid','refunded') OR (i.status='part_paid' AND s.counts='each')) THEN floor(g.goods * least(i.total, i.received - i.refunded) * s.rate_bp / (i.total::numeric * 10000))::bigint ELSE 0 END earned
  FROM commission_sales s JOIN invoices i ON i.id=s.invoice_id LEFT JOIN contacts c ON c.id=i.contact_id
    JOIN invoice_versions v ON v.invoice_id=i.id AND v.version=COALESCE(i.sent_version, i.current_version) CROSS JOIN LATERAL (SELECT (v.subtotal - COALESCE((v.content->>'discount')::bigint,0))::numeric goods) g
  WHERE s.workspace_id=$1 AND s.seller_id IS NOT NULL AND i.kind='invoice' AND NOT i.test) x`;

export const listSellers = (ws: string) => q<Seller>(`SELECT id, user_id, name, rate_bp, active FROM sellers WHERE workspace_id=$1 ORDER BY active DESC, created_at`, [ws]);
export const getCounts = async (ws: string): Promise<Counts> => (await q1<{ c: Counts }>(`SELECT commission_counts c FROM payment_settings WHERE workspace_id=$1`, [ws]))?.c ?? "full";
export async function saveCounts(ws: string, userId: string, raw: unknown) {
  const v = z.enum(["full", "each"]).parse(raw);
  await q(`INSERT INTO payment_settings(workspace_id, commission_counts) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET commission_counts=$2, updated_at=now()`, [ws, v]);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "commission.settings", entityType: "workspace", entityId: ws, metadata: { counts: v } });
}

const Rate = z.number().int().min(0).max(10_000, "A percentage cannot be more than 100");
export const SellerInput = z.object({ id: z.string().uuid().nullable().default(null), userId: z.string().uuid().nullable().default(null), name: z.string().trim().min(1, "Write a name").max(120), rateBp: Rate, active: z.boolean().default(true) }).strict();
/** A new percentage counts for sales whose first money comes in from now on. */
export async function saveSeller(ws: string, userId: string, raw: unknown) {
  const b = SellerInput.parse(raw);
  let id = b.id;
  if (id) { if (!(await q1(`UPDATE sellers SET name=$3, rate_bp=$4, active=$5 WHERE workspace_id=$1 AND id=$2 RETURNING id`, [ws, id, b.name, b.rateBp, b.active]))) throw notFound("Seller"); }
  else {
    if (b.userId && !(await listTeam(ws)).some((m) => m.id === b.userId)) throw notFound("Team member");
    id = (await q1<{ id: string }>(`INSERT INTO sellers(workspace_id, user_id, name, rate_bp) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, [ws, b.userId, b.name, b.rateBp]))?.id ?? null;
    if (!id) throw new AppError("ALREADY", "This person is already on the list", 409);
  }
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "commission.seller", entityType: "seller", entityId: id, metadata: { rateBp: b.rateBp, active: b.active } });
  return { id };
}

type Terms = { seller_id: string | null; rate_bp: number };
/**
 * Who sold it, without asking anybody: what a person said on the quote, then the first of these people who earns commission:
 * the seller on the order, the person who has the customer's chat, whoever made the quote, whoever made the invoice.
 */
async function guess(i: Pick<Invoice, "id" | "workspace_id" | "contact_id" | "source_type" | "source_id" | "created_by">, c?: PoolClient): Promise<Terms | null> {
  const quote = i.source_type === "quote" ? i.source_id : null;
  const said = quote ? await q1<Terms>(`SELECT seller_id, rate_bp FROM commission_sales WHERE invoice_id=$1`, [quote], c) : null;
  if (said) return said;
  return q1<Terms>(`WITH who(n, person) AS (
      SELECT 1, 'user:'||sold_by FROM open_orders WHERE workspace_id=$1 AND (invoice_id=$2 OR quote_id=$3)
      UNION ALL (SELECT 2, t.assigned_to FROM inbox_threads t WHERE t.workspace_id=$1 AND t.contact_id=$4 AND t.assigned_to LIKE 'user:%' ORDER BY (t.id = COALESCE((SELECT o.thread_id FROM open_orders o WHERE o.workspace_id=$1 AND (o.invoice_id=$2 OR o.quote_id=$3) LIMIT 1), (SELECT x.source_id FROM invoices x WHERE x.id=COALESCE($3,$2) AND x.source_type='thread'))) DESC NULLS LAST, t.last_inbound_at DESC NULLS LAST LIMIT 1)
      UNION ALL SELECT 3, created_by FROM invoices WHERE workspace_id=$1 AND id=$3 UNION ALL SELECT 4, $5)
    SELECT s.id seller_id, s.rate_bp FROM who JOIN sellers s ON s.workspace_id=$1 AND s.active AND who.person='user:'||s.user_id ORDER BY who.n LIMIT 1`, [i.workspace_id, i.id, quote, i.contact_id, i.created_by], c);
}
/** Called where confirmed money is added up, with the invoice locked. Keeps the seller and the terms as they are at the first money. */
export async function firstMoney(c: PoolClient, i: Invoice) {
  if (i.test || i.kind !== "invoice" || (await q1(`SELECT 1 FROM commission_sales WHERE invoice_id=$1`, [i.id], c))) return;
  const t = await guess(i, c); if (!t) return;
  await q(`INSERT INTO commission_sales(invoice_id, workspace_id, seller_id, rate_bp, counts, set_by) SELECT $1,$2,$3,$4,COALESCE((SELECT commission_counts FROM payment_settings WHERE workspace_id=$2),'full'),'system' ON CONFLICT DO NOTHING`, [i.id, i.workspace_id, t.seller_id, t.rate_bp], c);
}
/** What is fixed for a sale, or whom Torch would pick when the first money comes in. */
export async function saleOf(ws: string, i: Invoice) {
  const s = await q1<Terms & { by_person: boolean }>(`SELECT seller_id, rate_bp, set_by<>'system' by_person FROM commission_sales WHERE workspace_id=$1 AND invoice_id=$2`, [ws, i.id]);
  if (s) return { ...s, fixed: true };
  const g = isOpenish(i) ? await guess(i) : null; return g ? { ...g, by_person: false, fixed: false } : null;
}
const isOpenish = (i: Invoice) => ["draft", "sent", "part_paid", "accepted"].includes(i.status) && Number(i.received) === 0;

/** Only an owner may give themselves commission or write down that they were paid. */
async function notSelf(c: PoolClient, ws: string, who: Who, ids: (string | null)[]) {
  if (who.role !== "owner" && (await q1(`SELECT 1 FROM sellers WHERE workspace_id=$1 AND user_id=$2 AND id=ANY($3::uuid[])`, [ws, who.id, ids.filter(Boolean)], c))) throw new AppError("OWN_COMMISSION", "Someone else must change your own commission", 403);
}
export const SaleInput = z.object({ invoiceId: z.string().uuid(), sellerId: z.string().uuid().nullable(), rateBp: Rate.nullable().default(null) }).strict();
export async function setSale(ws: string, who: Who, raw: unknown) {
  const b = SaleInput.parse(raw);
  return tx(async (c) => {
    const i = await lockInvoice(c, ws, b.invoiceId);
    if (i.test) throw new AppError("TEST", "Test invoices earn no commission", 409);
    if (i.status === "cancelled" || i.status === "declined") throw new AppError("CLOSED", `This ${i.kind} is ${i.status}`, 409);
    const had = await q1<Terms>(`SELECT seller_id, rate_bp FROM commission_sales WHERE invoice_id=$1`, [i.id], c), s = b.sellerId ? await q1<Seller>(`SELECT * FROM sellers WHERE workspace_id=$1 AND id=$2`, [ws, b.sellerId], c) : null;
    if (b.sellerId && !s) throw notFound("Seller");
    await notSelf(c, ws, who, [b.sellerId, had?.seller_id ?? null]);
    const rate = b.rateBp ?? (had && had.seller_id === b.sellerId ? had.rate_bp : (s?.rate_bp ?? 0));
    await q(`INSERT INTO commission_sales(invoice_id, workspace_id, seller_id, rate_bp, counts, set_by) SELECT $1,$2,$3,$4,COALESCE((SELECT commission_counts FROM payment_settings WHERE workspace_id=$2),'full'),$5 ON CONFLICT (invoice_id) DO UPDATE SET seller_id=$3, rate_bp=$4, set_by=$5`, [i.id, ws, b.sellerId, rate, `user:${who.id}`], c);
    await audit({ workspaceId: ws, actor: `user:${who.id}`, action: "commission.sale", entityType: "invoice", entityId: i.id, metadata: { from: had, to: { seller_id: b.sellerId, rate_bp: rate } } }, c);
    return { ok: true };
  });
}

export type Balance = { seller_id: string; currency: string; earned: string; paid: string; owed: string; coming: string };
/** Can be below zero: a refund after someone was paid is taken off their next commission. */
export const balances = (ws: string, sellerId: string | null = null, c?: PoolClient) => q<Balance>(`WITH l AS (${LINES} WHERE $2::uuid IS NULL OR x.seller_id=$2), p AS (SELECT seller_id, currency, sum(amount) paid FROM commission_payouts WHERE workspace_id=$1 AND voided_at IS NULL AND ($2::uuid IS NULL OR seller_id=$2) GROUP BY 1,2),
    e AS (SELECT seller_id, currency, sum(earned) earned, sum(coming) coming FROM l GROUP BY 1,2)
  SELECT seller_id, currency, COALESCE(earned,0)::text earned, COALESCE(paid,0)::text paid, (COALESCE(earned,0)-COALESCE(paid,0))::text owed, COALESCE(coming,0)::text coming FROM e FULL JOIN p USING (seller_id, currency) ORDER BY COALESCE(earned,0)-COALESCE(paid,0) DESC, currency`, [ws, sellerId], c);
export const sellerSales = (ws: string, sellerId: string, limit = 50) => q<Sale>(`SELECT * FROM (${LINES}) x WHERE x.seller_id=$2 AND (x.earned > 0 OR x.coming > 0 OR x.status='refunded') ORDER BY COALESCE(x.last_paid, x.sent_at) DESC NULLS LAST LIMIT ${Math.floor(limit)}`, [ws, sellerId]);
export const payouts = (ws: string, sellerId: string) => q<{ id: string; amount: string; currency: string; paid_on: string }>(`SELECT id, amount, currency, to_char(paid_on,'YYYY-MM-DD') paid_on FROM commission_payouts WHERE workspace_id=$1 AND seller_id=$2 AND voided_at IS NULL ORDER BY paid_on DESC, created_at DESC LIMIT 50`, [ws, sellerId]);
/** Paid sales since the first seller was added that earn nobody anything, so a missed one is easy to find. */
export const withoutSeller = (ws: string) => q<{ id: string; number: string; customer: string | null; total: string; currency: string }>(`SELECT i.id, i.number, c.name customer, i.total, i.currency FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.workspace_id=$1 AND i.kind='invoice' AND NOT i.test AND i.status='paid' AND i.paid_at >= (SELECT min(created_at) FROM sellers WHERE workspace_id=$1)
  AND NOT EXISTS (SELECT 1 FROM commission_sales s WHERE s.invoice_id=i.id) ORDER BY i.paid_at DESC LIMIT 50`, [ws]);
export const sellerOf = (ws: string, userId: string) => q1<Seller>(`SELECT id, user_id, name, rate_bp, active FROM sellers WHERE workspace_id=$1 AND user_id=$2`, [ws, userId]);

export const PayoutInput = z.object({ id: z.string().uuid(), sellerId: z.string().uuid(), currency: z.enum(CURRENCIES), amount: z.number().int().min(1).max(1e13), paidOn: z.string().date() }).strict();
/** Writes down money a person already paid outside Torch, and counts it as an expense. */
export async function recordPayout(ws: string, who: Who, raw: unknown) {
  const b = PayoutInput.parse(raw);
  return tx(async (c) => {
    const s = await q1<Seller>(`SELECT * FROM sellers WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [ws, b.sellerId], c); if (!s) throw notFound("Seller");
    await notSelf(c, ws, who, [s.id]);
    if (await q1(`SELECT 1 FROM commission_payouts WHERE workspace_id=$1 AND id=$2`, [ws, b.id], c)) return { id: b.id, created: false };
    if (!(await q1<{ ok: boolean }>(`SELECT $2::date <= ${TODAY} ok`, [ws, b.paidOn], c))!.ok) throw new AppError("FUTURE", "The date is in the future", 422);
    const owed = Number((await balances(ws, s.id, c)).find((x) => x.currency === b.currency)?.owed ?? 0);
    if (b.amount > owed) throw new AppError("TOO_MUCH", `Torch counts ${show(Math.max(0, owed), b.currency)} to pay ${s.name}. Check the amount.`, 409);
    // Everyone who sees Money sees expenses, so the entry does not say whose commission it is.
    const e = (await q1<{ id: string }>(`INSERT INTO expenses(workspace_id, spent_on, amount, currency, category, created_by) VALUES ($1,$2,$3,$4,'Commission',$5) RETURNING id`, [ws, b.paidOn, b.amount, b.currency, who.id], c))!;
    await q(`INSERT INTO commission_payouts(id, workspace_id, seller_id, currency, amount, paid_on, expense_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [b.id, ws, s.id, b.currency, b.amount, b.paidOn, e.id, who.id], c);
    await audit({ workspaceId: ws, actor: `user:${who.id}`, action: "commission.paid", entityType: "seller", entityId: s.id, metadata: { amount: b.amount, currency: b.currency } }, c);
    return { id: b.id, created: true };
  });
}
export async function voidPayout(ws: string, who: Who, id: string) {
  return tx(async (c) => {
    const p = await q1<{ seller_id: string; expense_id: string | null }>(`SELECT seller_id, expense_id FROM commission_payouts WHERE workspace_id=$1 AND id=$2 AND voided_at IS NULL FOR UPDATE`, [ws, id], c); if (!p) throw notFound("Payment");
    await notSelf(c, ws, who, [p.seller_id]);
    await q(`UPDATE commission_payouts SET voided_at=now() WHERE id=$1`, [id], c);
    await q(`UPDATE expenses SET removed_at=now() WHERE id=$1 AND removed_at IS NULL`, [p.expense_id], c);
    await audit({ workspaceId: ws, actor: `user:${who.id}`, action: "commission.unpaid", entityType: "seller", entityId: p.seller_id }, c);
    return { ok: true };
  });
}

export const percent = (bp: number) => `${bp / 100}%`;
/** Plain text the owner can send to the seller. */
export function statement(brand: string, s: Seller, b: Balance[], sales: Sale[]) {
  const l = sales.filter((x) => Number(x.earned) > 0).slice(0, 20).map((x) => `- ${x.number}${x.customer ? `, ${x.customer}` : ""}: ${show(x.earned, x.currency)} (${percent(x.rate_bp)} of ${show(x.goods, x.currency)})`);
  return [`Commission for ${s.name}, ${brand}`, ...(l.length ? ["", "Latest sales:", ...l] : []), "", ...b.map((x) => `Earned ${show(x.earned, x.currency)}, paid ${show(x.paid, x.currency)}, to be paid ${show(Math.max(0, Number(x.owed)), x.currency)}`)].join("\n");
}

/** Once a month: says that commission is ready to check. No names or amounts, because everyone in the brand reads notices. */
export async function commissionTick() {
  let n = 0;
  for (const w of await q<{ id: string; month: string }>(`SELECT w.id, to_char(now() AT TIME ZONE w.timezone,'YYYY-MM') "month" FROM workspaces w LEFT JOIN payment_settings p ON p.workspace_id=w.id WHERE EXISTS (SELECT 1 FROM sellers s WHERE s.workspace_id=w.id) AND p.commission_noticed IS DISTINCT FROM to_char(now() AT TIME ZONE w.timezone,'YYYY-MM')`)) {
    const ready = (await balances(w.id)).some((b) => Number(b.owed) > 0);
    await tx(async (c) => {
      await q(`INSERT INTO payment_settings(workspace_id, commission_noticed) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET commission_noticed=$2`, [w.id, w.month], c);
      if (ready) await notify({ workspaceId: w.id, severity: "info", kind: "commission", message: "Commission is worked out and ready to check. Open Money, Commission.", entityType: "commission" }, c);
    });
    if (ready) n++;
  }
  return n;
}
