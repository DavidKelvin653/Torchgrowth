import { q } from "@/lib/db";

/**
 * Which paid orders belong to a mission, and what they left. Read from the records each time, so a refund or a cost entered later counts at once.
 * An order counts once: because it came through one of the launch's links, or because the buyer had joined its list. That links a sale to
 * the mission; it does not prove that the mission caused it.
 */
type Line = { name: string; quantity: number; unitPrice: number; productId?: string | null };
type Row = { id: string; contact_id: string | null; total: string; currency: string; status: string; items: Line[]; link_id: string | null; has_code: boolean; occurred_at: Date; invoice: { status: string; received: number; refunded: number; items: Line[] } | null; cost: string | null; costless: number; lines: number };
export type Sale = { id: string; contact: string | null; link: string | null; /** It came through a link that is not one of ours, or that we do not know. */ coded: boolean; at: Date; currency: string; gross: number; back: number; cost: number | null };

/** Every paid sale of a product between two moments. Practice invoices never become one. */
export async function salesOf(workspaceId: string, product: { id: string; name: string }, from: Date, to: Date): Promise<Sale[]> {
  const rows = await q<Row>(
    `SELECT o.id, o.contact_id, o.total::text, o.currency, o.status, o.items, l.id link_id, o.link_code IS NOT NULL has_code, o.occurred_at,
            CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object('status', i.status, 'received', i.received, 'refunded', i.refunded, 'items', v.content->'items') END invoice, g.cost::text "cost", COALESCE(g.costless,0)::int costless, COALESCE(g.lines,0)::int lines
       FROM commerce_orders o LEFT JOIN tracked_links l ON l.workspace_id=o.workspace_id AND l.code=o.link_code
       LEFT JOIN invoices i ON i.workspace_id=o.workspace_id AND i.kind='invoice' AND NOT i.test AND o.external_ref='invoice:' || i.number LEFT JOIN invoice_versions v ON v.invoice_id=i.id AND v.version=i.sent_version
       LEFT JOIN LATERAL (SELECT sum(t.quantity*t.unit_cost) "cost", count(*) FILTER (WHERE t.unit_cost IS NULL) costless, count(*) lines FROM open_orders p JOIN open_order_items t ON t.order_id=p.id JOIN product_variants k ON k.id=t.variant_id WHERE p.invoice_id=i.id AND k.product_id=$2) g ON true
      WHERE o.workspace_id=$1 AND o.occurred_at >= $3 AND o.occurred_at < $4 ORDER BY o.occurred_at, o.id`, [workspaceId, product.id, from, to]);
  const costs = await q<{ cost: string | null }>(`SELECT DISTINCT v.cost::text "cost" FROM product_variants v WHERE v.workspace_id=$1 AND v.product_id=$2 AND v.archived_at IS NULL`, [workspaceId, product.id]), one = costs.length === 1 && costs[0]!.cost !== null ? Number(costs[0]!.cost) : null;
  const name = product.name.toLowerCase(), ours = (x: Line) => (x.productId ? x.productId === product.id : new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(String(x.name).toLowerCase()));
  return rows.flatMap((r) => {
    const all = (r.invoice?.items?.length ? r.invoice.items : r.items) ?? [], mine = all.filter(ours), sum = (l: Line[]) => l.reduce((n, x) => n + x.quantity * x.unitPrice, 0);
    // A shop that sends no items says nothing about what was sold, so only a link of the mission can make it count.
    if (all.length ? !mine.length : !r.link_id) return [];
    const share = all.length && sum(all) > 0 ? sum(mine) / sum(all) : 1, total = Math.round(Number(r.total) * 100), kept = r.invoice ? (["refunded", "cancelled"].includes(r.invoice.status) ? r.invoice.received : total) - r.invoice.refunded : r.status === "paid" ? total : 0;
    const gross = Math.round(total * share), net = Math.round(Math.max(0, kept) * share), units = mine.reduce((n, x) => n + x.quantity, 0);
    return [{ id: r.id, contact: r.contact_id, link: r.link_id, coded: r.has_code, at: r.occurred_at, currency: r.currency, gross, back: gross - net, cost: r.lines ? (r.costless ? null : Number(r.cost)) : units && one !== null ? units * one : null }];
  });
}
export const netOf = (l: Sale[], currency: string) => l.filter((s) => s.currency === currency).reduce((n, s) => n + s.gross - s.back, 0);

export type Results = { orders: number; byLink: number; byList: number; gross: number; refunds: number; refunded: number; net: number; goods: number; direct: number; left: number; missing: string[] };
export function resultsOf(currency: string, sales: (Sale & { by: "link" | "list" })[], direct: { currency: string; amount: number }[]): Results {
  const mine = sales.filter((s) => s.currency === currency), gross = mine.reduce((n, s) => n + s.gross, 0), refunds = mine.reduce((n, s) => n + s.back, 0), missing: string[] = [];
  // Money given back in full: the goods are taken to have come back too.
  const kept = mine.filter((s) => s.gross > s.back), unknown = kept.filter((s) => s.cost === null).length, goods = kept.reduce((n, s) => n + (s.cost ?? 0), 0), spent = direct.filter((d) => d.currency === currency).reduce((n, d) => n + d.amount, 0), other = sales.length - mine.length, strange = direct.some((d) => d.currency !== currency && d.amount > 0);
  if (unknown) missing.push(`What the goods cost you is not known for ${unknown} ${unknown === 1 ? "order" : "orders"}`);
  if (!direct.length) missing.push("No campaign costs were entered");
  if (strange) missing.push("Campaign costs in another currency are not taken off");
  if (other) missing.push(`${other} paid in another currency ${other === 1 ? "is" : "are"} not in these sums`);
  if (mine.length) missing.push("Payment fees, delivery and seller commission are not taken off");
  return { orders: mine.length, byLink: mine.filter((s) => s.by === "link").length, byList: mine.filter((s) => s.by === "list").length, gross, refunds, refunded: mine.filter((s) => s.back > 0).length, net: gross - refunds, goods, direct: spent, left: gross - refunds - goods - spent, missing };
}
