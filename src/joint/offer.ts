import type { PoolClient } from "pg";
import { q, q1 } from "@/lib/db";

/** What is sold in a mission, as the records say now. Money is in the smallest unit. */
export type Term = { id: string | null; name: string; price: number | null; cost: number | null };
export type Offer = { id: string; terms: Term[]; max_discount: number; min_stock: number; approved_at: Date; by: string | null };
export type Goods = { product: string; active: boolean; currency: string | null; terms: Term[]; /** Null when this product's stock is not counted. */ free: number | null };
export type Pause = "person" | "launch" | "offer_missing" | "offer_changed" | "stock" | "budget";

export async function goodsOf(workspaceId: string, productId: string, c?: PoolClient): Promise<Goods> {
  const p = (await q1<{ name: string; status: string; currency: string | null; price: string | null; availability: string }>(`SELECT name, status, currency, round(price*100)::bigint::text price, availability FROM products WHERE workspace_id=$1 AND id=$2`, [workspaceId, productId], c))!;
  const v = await q<{ id: string; name: string; price: string | null; cost: string | null; free: number; counted: boolean }>(`SELECT v.id, v.name, v.price::text price, v.cost::text "cost", v.on_hand-v.reserved free, EXISTS (SELECT 1 FROM stock_movements m WHERE m.variant_id=v.id) counted FROM product_variants v WHERE v.workspace_id=$1 AND v.product_id=$2 AND v.archived_at IS NULL ORDER BY v.id`, [workspaceId, productId], c);
  const n = (x: string | null) => (x === null ? null : Number(x));
  return { product: p.name, active: p.status === "ACTIVE" && p.availability !== "sold", currency: p.currency, free: v.some((x) => x.counted) ? v.reduce((s, x) => s + Math.max(0, x.free), 0) : null,
    terms: v.length ? v.map((x) => ({ id: x.id, name: x.name, price: n(x.price) ?? n(p.price), cost: n(x.cost) })) : [{ id: null, name: "", price: n(p.price), cost: null }] };
}
/** The price and the cost of every option, whatever the order of the keys. */
const key = (t: Term[]) => t.map((x) => `${x.id}:${x.price}:${x.cost}`).sort().join("|");
export const sameTerms = (a: Term[], b: Term[]) => key(a) === key(b);
/** The biggest whole discount that sells no option below its cost. Null when a price or a cost is missing. */
export function roomFor(terms: Term[]): number | null {
  if (!terms.length || terms.some((t) => t.price === null || t.cost === null || t.price <= 0)) return null;
  return Math.max(0, Math.min(...terms.map((t) => Math.floor(((t.price! - t.cost!) * 100) / t.price!))));
}
export const lowest = (terms: Term[]) => { const l = terms.flatMap((t) => (t.price === null ? [] : [t.price])); return l.length ? Math.min(...l) : null; };

/** What stands in the way now, or null. The first one found is enough to hold everything. */
export function blockOf(o: { launchOpen: boolean; offer: Pick<Offer, "terms" | "min_stock"> | null; goods: Goods; spent: number; maxSpend: number }): Exclude<Pause, "person"> | null {
  if (!o.launchOpen) return "launch";
  if (!o.offer) return "offer_missing";
  if (!o.goods.active || !sameTerms(o.offer.terms, o.goods.terms)) return "offer_changed";
  if (o.goods.free !== null && o.goods.free < o.offer.min_stock) return "stock";
  if (o.spent > 0 && o.spent >= o.maxSpend) return "budget";
  return null;
}
