import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { CURRENCIES } from "@/lib/minor";

/**
 * Stock by option. `on_hand` is what is physically in the shop, `reserved` is the part promised to confirmed orders, and what can
 * still be sold is the difference. Every change goes through `move`, which writes one history line in the same transaction.
 */
export type Variant = { id: string; product_id: string; product: string; name: string; price: string | null; currency: string | null; cost: string | null; on_hand: number; reserved: number; low_at: number | null };
type Kind = "opening" | "received" | "count" | "removed" | "reserved" | "released" | "sold" | "returned";
export const label = (product: string, option: string) => (option ? `${product}, ${option}` : product);

export async function move(c: PoolClient, m: { workspaceId: string; variantId: string; kind: Kind; change: number; reserve: number; actor: string; reason?: string | null; orderId?: string | null }) {
  // Checked and changed in one statement: of two people after the last item, the second finds nothing left.
  const v = await q1<{ on_hand: number; reserved: number; low_at: number | null; name: string; product: string }>(`UPDATE product_variants v SET on_hand=on_hand+$3, reserved=GREATEST(reserved+$4, 0) FROM products p WHERE v.workspace_id=$1 AND v.id=$2 AND p.id=v.product_id AND ($5 OR (v.on_hand - v.reserved >= $4 AND v.archived_at IS NULL)) RETURNING v.on_hand, v.reserved, v.low_at, v.name, p.name product`,
    [m.workspaceId, m.variantId, m.change, m.reserve, m.kind !== "reserved"], c);
  if (!v) {
    const x = await q1<{ name: string; product: string; free: number; gone: boolean }>(`SELECT v.name, p.name product, v.on_hand-v.reserved free, v.archived_at IS NOT NULL gone FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.workspace_id=$1 AND v.id=$2`, [m.workspaceId, m.variantId], c);
    if (!x) throw notFound("Item");
    throw new AppError("OUT_OF_STOCK", x.gone || x.free <= 0 ? `${label(x.product, x.name)} is sold out` : `Only ${x.free} of ${label(x.product, x.name)} left`, 409);
  }
  await q(`INSERT INTO stock_movements(workspace_id, variant_id, kind, change, reserve_change, on_hand, reserved, reason, order_id, actor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [m.workspaceId, m.variantId, m.kind, m.change, m.reserve, v.on_hand, v.reserved, m.reason ?? null, m.orderId ?? null, m.actor], c);
  const free = v.on_hand - v.reserved, before = free - m.change + m.reserve, what = label(v.product, v.name);
  if (free < 0 && before >= 0) await notify({ workspaceId: m.workspaceId, severity: "danger", kind: "stock", message: `${what}: more is promised than you have. Count it and check the open orders.`, entityType: "variant", entityId: m.variantId }, c);
  else if (v.low_at !== null && free <= v.low_at && before > v.low_at) await notify({ workspaceId: m.workspaceId, severity: "warning", kind: "stock", message: free === 0 ? `${what} is sold out.` : `${what} is running low: ${free} left.`, entityType: "variant", entityId: m.variantId }, c);
  return v;
}

const Qty = z.number().int().min(0).max(1_000_000), Money = z.number().int().min(1).max(1e13), Name = z.string().trim().max(80);
const Option = z.object({ name: Name, quantity: Qty, price: Money.nullable().default(null), cost: z.number().int().min(0).max(1e13).nullable().default(null), lowAt: Qty.nullable().default(null) }).strict();
export const TrackInput = z.object({ productId: z.string().uuid().nullable().default(null), name: z.string().trim().min(1).max(160).optional(), price: Money.optional(), currency: z.enum(CURRENCIES).default("NGN"), options: z.array(Option).min(1).max(60) }).strict();
/** Starts counting stock for a new product, or adds options to one that exists. */
export async function trackProduct(workspaceId: string, actor: string, raw: unknown) {
  const b = TrackInput.parse(raw), names = b.options.map((o) => o.name.toLowerCase());
  if (new Set(names).size !== names.length) throw new AppError("SAME_OPTION", "Two options have the same name", 422);
  if (b.options.length > 1 && names.includes("")) throw new AppError("NAME_OPTION", "Give every option a name, such as Red, size M", 422);
  if (!b.productId) await (await import("@/domain/plan-limits")).assertRoom(workspaceId, "items");
  return tx(async (c) => {
    let id = b.productId;
    if (id) {
      if (!(await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=$2 AND status='ACTIVE' FOR UPDATE`, [workspaceId, id], c))) throw notFound("Product");
      const had = await q<{ name: string }>(`SELECT lower(name) name FROM product_variants WHERE product_id=$1 AND archived_at IS NULL`, [id], c);
      if (had.some((h) => names.includes(h.name))) throw new AppError("SAME_OPTION", "This product already has that option", 409);
      if (had.length && (names.includes("") || had.some((h) => !h.name))) throw new AppError("NAME_OPTION", "Give every option a name, including the first one", 422);
    } else {
      if (!b.name || !b.price) throw new AppError("INCOMPLETE", "Give the product a name and a price", 422);
      id = (await q1<{ id: string }>(`INSERT INTO products(workspace_id, name, kind, price, currency) VALUES ($1,$2,'other',$3::numeric/100,$4) RETURNING id`, [workspaceId, b.name, b.price, b.currency], c))!.id;
    }
    for (const o of b.options) {
      const v = (await q1<{ id: string }>(`INSERT INTO product_variants(workspace_id, product_id, name, price, cost, low_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [workspaceId, id, o.name, o.price, o.cost, o.lowAt], c))!;
      await move(c, { workspaceId, variantId: v.id, kind: "opening", change: o.quantity, reserve: 0, actor });
    }
    await audit({ workspaceId, actor, action: "stock.track", entityType: "product", entityId: id, metadata: { options: b.options.length } }, c);
    return { id };
  });
}
export const VariantInput = z.object({ name: Name, price: Money.nullable(), cost: z.number().int().min(0).max(1e13).nullable(), lowAt: Qty.nullable() }).strict();
export async function saveVariant(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = VariantInput.parse(raw);
  const r = await q1(`UPDATE product_variants SET name=$3, price=$4, cost=$5, low_at=$6 WHERE workspace_id=$1 AND id=$2 AND archived_at IS NULL RETURNING id`, [workspaceId, id, b.name, b.price, b.cost, b.lowAt]).catch((e: { code?: string }) => { if (e.code === "23505") throw new AppError("SAME_OPTION", "Another option has this name", 409); throw e; });
  if (!r) throw notFound("Item");
  await audit({ workspaceId, actor, action: "stock.edit", entityType: "variant", entityId: id, metadata: { price: b.price, cost: b.cost } });
}
/** Stops selling an option. Its history stays. */
export async function archiveVariant(workspaceId: string, actor: string, id: string) {
  const r = await q1<{ reserved: number }>(`SELECT reserved FROM product_variants WHERE workspace_id=$1 AND id=$2 AND archived_at IS NULL`, [workspaceId, id]);
  if (!r) throw notFound("Item");
  if (!(await q1(`UPDATE product_variants SET archived_at=now() WHERE id=$1 AND reserved=0 RETURNING id`, [id]))) throw new AppError("PROMISED", "Some are promised to open orders. Finish or cancel those first.", 409);
  await audit({ workspaceId, actor, action: "stock.archive", entityType: "variant", entityId: id });
}
export const ChangeInput = z.object({ kind: z.enum(["received", "removed"]), quantity: z.number().int().min(1).max(1_000_000), reason: z.string().trim().max(200).nullable().default(null) }).strict().refine((x) => x.kind === "received" || (x.reason?.length ?? 0) >= 3, "Say why, for example: damaged");
export async function changeStock(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = ChangeInput.parse(raw);
  return tx(async (c) => { const v = await move(c, { workspaceId, variantId: id, kind: b.kind, change: b.kind === "received" ? b.quantity : -b.quantity, reserve: 0, actor, reason: b.reason }); return { onHand: v.on_hand }; });
}
export const CountInput = z.array(z.object({ id: z.string().uuid(), counted: Qty, /** What the screen showed, to notice a sale made during the count. */ seen: z.number().int() }).strict()).min(1).max(500);
/** A physical count, including what is set aside for customers. Matches are recorded too, so accuracy can be measured. */
export async function countStock(workspaceId: string, actor: string, raw: unknown) {
  const rows = CountInput.parse(raw).sort((a, b) => a.id.localeCompare(b.id));
  return tx(async (c) => {
    const again: string[] = []; let matched = 0, changed = 0;
    for (const r of rows) {
      const v = await q1<{ on_hand: number; name: string; product: string }>(`SELECT v.on_hand, v.name, p.name product FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.workspace_id=$1 AND v.id=$2 AND v.archived_at IS NULL FOR UPDATE OF v`, [workspaceId, r.id], c);
      if (!v) throw notFound("Item");
      if (v.on_hand !== r.seen) { again.push(label(v.product, v.name)); continue; }
      await move(c, { workspaceId, variantId: r.id, kind: "count", change: r.counted - v.on_hand, reserve: 0, actor, reason: r.counted === v.on_hand ? "Matched" : `Counted ${r.counted}, recorded ${v.on_hand}` });
      if (r.counted === v.on_hand) matched++; else changed++;
    }
    return { matched, changed, again };
  });
}

// ---- reading ----------------------------------------------------------------------------------------
const VCOLS = `v.id, v.product_id, p.name product, v.name, COALESCE(v.price, round(p.price*100)::bigint)::text price, p.currency, v.cost::text cost, v.on_hand, v.reserved, v.low_at`;
export const listVariants = (workspaceId: string) => q<Variant>(`SELECT ${VCOLS} FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.workspace_id=$1 AND v.archived_at IS NULL AND p.status='ACTIVE' ORDER BY lower(p.name), lower(v.name) LIMIT 1000`, [workspaceId]);
export async function getVariant(workspaceId: string, id: string) {
  const v = await q1<Variant & { own_price: string | null }>(`SELECT ${VCOLS}, v.price::text own_price FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.workspace_id=$1 AND v.id=$2 AND v.archived_at IS NULL`, [workspaceId, id]);
  if (!v) throw notFound("Item");
  const history = await q<{ id: string; kind: Kind; change: number; reserve_change: number; on_hand: number; reason: string | null; order_id: string | null; number: string | null; who: string; at: Date }>(`SELECT m.id, m.kind, m.change, m.reserve_change, m.on_hand, m.reason, m.order_id, o.number, COALESCE(u.email, CASE WHEN m.actor LIKE 'agent:%' THEN initcap(substr(m.actor,7)) || ' agent' WHEN m.actor LIKE 'customer:%' THEN 'The customer' ELSE 'Torch' END) who, m.at
      FROM stock_movements m LEFT JOIN open_orders o ON o.id=m.order_id LEFT JOIN users u ON 'user:' || u.id = m.actor WHERE m.variant_id=$1 ORDER BY m.id DESC LIMIT 100`, [id]);
  return { variant: v, history };
}
export type Reorder = { id: string; what: string; free: number; sold30: number; daysLeft: number | null; order: number | null; low: boolean };
/** Runs out at the last 30 days' pace. A pace needs at least three sales; below that only the owner's own low mark speaks. */
/** `soldOut` also lists items at zero that did not sell lately, for a direct question. The weekly list leaves them out. */
export async function reorderList(workspaceId: string, soldOut = false): Promise<Reorder[]> {
  const rows = await q<{ id: string; product: string; name: string; free: number; low_at: number | null; sold: number; span: number }>(`SELECT v.id, p.name product, v.name, v.on_hand-v.reserved free, v.low_at, COALESCE(s.sold,0)::int sold, LEAST(30, GREATEST(7, ceil(extract(epoch FROM now()-v.created_at)/86400)))::int span
      FROM product_variants v JOIN products p ON p.id=v.product_id AND p.status='ACTIVE' LEFT JOIN LATERAL (SELECT sum(i.quantity) sold FROM open_order_items i JOIN open_orders o ON o.id=i.order_id AND NOT o.test AND o.stock_state='taken' AND COALESCE(o.paid_at,o.delivered_at) > now() - interval '30 days' WHERE i.variant_id=v.id) s ON true WHERE v.workspace_id=$1 AND v.archived_at IS NULL`, [workspaceId]);
  return rows.map((r) => {
    const rate = r.sold >= 3 ? r.sold / r.span : null, left = rate ? Math.max(0, Math.floor(r.free / rate)) : null, low = r.low_at !== null && r.free <= r.low_at;
    return { id: r.id, what: label(r.product, r.name), free: r.free, sold30: r.sold, daysLeft: left, order: rate ? Math.max(0, Math.ceil(rate * 30) - Math.max(0, r.free)) || null : null, low };
  }).filter((r) => r.low || r.free < 0 || (soldOut && r.free === 0) || (r.daysLeft !== null && r.daysLeft <= 10)).sort((a, b) => (a.daysLeft ?? 99) - (b.daysLeft ?? 99) || a.free - b.free);
}
export async function lastCount(workspaceId: string) {
  return q1<{ matched: number; total: number; at: Date | null }>(`WITH l AS (SELECT DISTINCT ON (variant_id) variant_id, change, at FROM stock_movements WHERE workspace_id=$1 AND kind='count' ORDER BY variant_id, id DESC) SELECT count(*) FILTER (WHERE change=0)::int matched, count(*)::int total, max(at) at FROM l`, [workspaceId]);
}
/** What was sold through orders and at the counter. Discounts are shared over the items. Sales from a connected online store are not included: they do not name an option. */
export async function salesReport(workspaceId: string, days = 30) {
  const base = `FROM open_order_items i JOIN open_orders o ON o.id=i.order_id AND NOT o.test AND o.status<>'cancelled' AND o.paid_at > now() - make_interval(days => $2) AND NOT EXISTS (SELECT 1 FROM invoices x WHERE x.id=o.invoice_id AND x.status='refunded') WHERE o.workspace_id=$1`;
  const net = `(i.quantity*i.unit_price*(1 - CASE WHEN o.subtotal>0 THEN o.discount::numeric/o.subtotal ELSE 0 END))`;
  const [items, staff, profit, slow] = await Promise.all([
    q<{ name: string; currency: string; units: number; sales: string }>(`SELECT i.name, o.currency, sum(i.quantity)::int units, round(sum(${net}))::text sales ${base} GROUP BY 1,2 ORDER BY 3 DESC, 1 LIMIT 10`, [workspaceId, days]),
    q<{ who: string; currency: string; orders: number; sales: string }>(`SELECT who, currency, count(DISTINCT id)::int orders, round(sum(net))::text sales FROM (SELECT COALESCE((SELECT email FROM users WHERE id=o.sold_by),'Not recorded') who, o.currency, o.id, ${net} net ${base}) x GROUP BY 1,2 ORDER BY sum(net) DESC LIMIT 20`, [workspaceId, days]),
    q<{ currency: string; sales: string; known: string; cost: string }>(`SELECT o.currency, round(sum(${net}))::text sales, COALESCE(round(sum(${net}) FILTER (WHERE i.unit_cost IS NOT NULL)),0)::text known, COALESCE(sum(i.quantity*i.unit_cost),0)::text AS cost ${base} GROUP BY 1 ORDER BY sum(${net}) DESC`, [workspaceId, days]),
    q<{ id: string; product: string; name: string; on_hand: number; days: number }>(`SELECT v.id, p.name product, v.name, v.on_hand, floor(extract(epoch FROM now()-COALESCE(l.at, v.created_at))/86400)::int days FROM product_variants v JOIN products p ON p.id=v.product_id AND p.status='ACTIVE' LEFT JOIN LATERAL (SELECT max(o.paid_at) at FROM open_order_items i JOIN open_orders o ON o.id=i.order_id AND NOT o.test WHERE i.variant_id=v.id) l ON true
        WHERE v.workspace_id=$1 AND v.archived_at IS NULL AND v.on_hand > 0 AND COALESCE(l.at, v.created_at) < now() - interval '45 days' ORDER BY 5 DESC LIMIT 10`, [workspaceId]),
  ]);
  return { items, staff, profit, slow };
}
/** The price a person saved for an option, or null. Never a guess. */
export const priceOf = (v: Pick<Variant, "price">) => (v.price && Number(v.price) > 0 ? Number(v.price) : null);
