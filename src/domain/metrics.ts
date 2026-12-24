import { q, q1 } from "@/lib/db";

/** Shared business metrics from recorded data. One currency at a time: amounts in other currencies are never added together. */
export const METRICS = ["revenue", "orders", "conversion_rate", "average_order", "repeat_rate", "cart_recovery_rate", "win_rate", "leads", "refund_rate", "website_rate"] as const;
export type MetricKey = (typeof METRICS)[number];
export const METRIC_LABEL: Record<MetricKey, string> = { revenue: "Revenue", orders: "Sales", conversion_rate: "Click-to-sale rate", average_order: "Average sale", repeat_rate: "Repeat customer rate", cart_recovery_rate: "Cart recovery rate", win_rate: "Deal win rate", leads: "New leads", refund_rate: "Refund rate", website_rate: "Website answer rate" };
export const isRate = (m: MetricKey) => m.endsWith("_rate");

export async function primaryCurrency(workspaceId: string) {
  return (await q1<{ currency: string }>(`SELECT currency FROM (SELECT currency, occurred_at at FROM conversions WHERE workspace_id=$1 AND currency IS NOT NULL UNION ALL SELECT currency, created_at FROM products WHERE workspace_id=$1 AND currency IS NOT NULL AND status='ACTIVE') x GROUP BY currency ORDER BY count(*) DESC, currency LIMIT 1`, [workspaceId]))?.currency ?? null;
}

export type Period = { revenue: number; sales: number; attributedRevenue: number; clicks: number; attributedSales: number; leads: number; orders: number; refunds: number; carts: number; recovered: number; won: number; lost: number; buyers: number; repeaters: number; costs: number; adSpend: number; adRevenue: number; aiCost: number; visits: number; answers: number };
/** Totals for [from, to). Refunded and cancelled orders are taken out of revenue. */
export async function periodStats(workspaceId: string, from: Date, to: Date, currency: string | null): Promise<Period> {
  const n = async (sql: string, extra: unknown[] = []) => (await q1<Record<string, string | number | null>>(sql, [workspaceId, from, to, ...extra]))!;
  const live = `NOT EXISTS (SELECT 1 FROM commerce_orders o WHERE o.workspace_id=v.workspace_id AND v.external_ref='order:'||o.external_ref AND o.status<>'paid')`;
  const [conv, clicks, lead, ord, cart, deal, buy, cost, ads, web, ai] = await Promise.all([
    n(`SELECT COALESCE(sum(revenue) FILTER (WHERE currency=$4),0) revenue, count(*) FILTER (WHERE event_type IN ('purchase','subscription')) sales, COALESCE(sum(revenue) FILTER (WHERE currency=$4 AND attribution_basis<>'none'),0) attributed,
        count(*) FILTER (WHERE event_type IN ('purchase','subscription') AND attribution_basis<>'none') asales FROM conversions v WHERE workspace_id=$1 AND occurred_at >= $2 AND occurred_at < $3 AND ${live}`, [currency]),
    n(`SELECT count(*) n FROM link_clicks c JOIN tracked_links l ON l.id=c.link_id WHERE l.workspace_id=$1 AND c.clicked_at >= $2 AND c.clicked_at < $3 AND c.device<>'bot'`),
    n(`SELECT count(*) n FROM contacts WHERE workspace_id=$1 AND created_at >= $2 AND created_at < $3 AND source <> 'import'`),
    n(`SELECT count(*) n, count(*) FILTER (WHERE status='refunded') refunds FROM commerce_orders WHERE workspace_id=$1 AND occurred_at >= $2 AND occurred_at < $3`),
    n(`SELECT count(*) n, count(*) FILTER (WHERE status='recovered') r FROM carts WHERE workspace_id=$1 AND abandoned_at >= $2 AND abandoned_at < $3`),
    n(`SELECT count(*) FILTER (WHERE stage='won') won, count(*) FILTER (WHERE stage='lost') lost FROM deals WHERE workspace_id=$1 AND closed_at >= $2 AND closed_at < $3`),
    n(`SELECT count(*) buyers, count(*) FILTER (WHERE before OR k > 1) rep FROM (SELECT o.contact_id, count(*) k, EXISTS (SELECT 1 FROM commerce_orders p WHERE p.contact_id=o.contact_id AND p.status='paid' AND p.occurred_at < $2) before FROM commerce_orders o WHERE o.workspace_id=$1 AND o.status='paid' AND o.contact_id IS NOT NULL AND o.occurred_at >= $2 AND o.occurred_at < $3 GROUP BY o.contact_id) x`),
    n(`SELECT COALESCE(sum(amount),0) n FROM campaign_costs WHERE workspace_id=$1 AND incurred_on >= $2::timestamptz::date AND incurred_on < $3::timestamptz::date AND currency=$4`, [currency]),
    n(`SELECT COALESCE(sum(r.spend),0) spend, COALESCE(sum(r.revenue),0) revenue FROM ad_results r JOIN ad_budget_plans p ON p.id=r.plan_id WHERE r.workspace_id=$1 AND r.period_end >= $2::timestamptz::date AND r.period_end < $3::timestamptz::date AND p.currency=$4`, [currency]),
    n(`SELECT (SELECT COALESCE(sum(t.views),0) FROM page_traffic t JOIN site_pages p ON p.id=t.page_id WHERE p.workspace_id=$1 AND t.day >= $2::timestamptz::date AND t.day < $3::timestamptz::date) visits, (SELECT count(*) FROM site_submissions WHERE workspace_id=$1 AND created_at >= $2::timestamptz::date AND created_at < $3::timestamptz::date) answers`),
    n(`SELECT COALESCE(sum(cost_usd),0) n FROM ai_usage WHERE workspace_id=$1 AND created_at >= $2 AND created_at < $3`),
  ]);
  const N = (x: unknown) => Number(x ?? 0);
  return { revenue: N(conv.revenue), sales: N(conv.sales), attributedRevenue: N(conv.attributed), attributedSales: N(conv.asales), clicks: N(clicks.n), leads: N(lead.n), orders: N(ord.n), refunds: N(ord.refunds), carts: N(cart.n), recovered: N(cart.r), won: N(deal.won), lost: N(deal.lost), buyers: N(buy.buyers), repeaters: N(buy.rep), costs: N(cost.n), adSpend: N(ads.spend), adRevenue: N(ads.revenue), aiCost: N(ai.n), visits: N(web.visits), answers: N(web.answers) };
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
/** Value plus the sample it rests on; null when nothing was recorded. */
export function readMetric(p: Period, m: MetricKey): { value: number | null; sample: number } {
  switch (m) {
    case "revenue": return { value: p.revenue, sample: p.sales };
    case "orders": return { value: p.sales, sample: p.sales };
    case "leads": return { value: p.leads, sample: p.leads };
    case "conversion_rate": return { value: ratio(p.attributedSales, p.clicks), sample: p.clicks };
    case "average_order": return { value: ratio(p.revenue, p.sales), sample: p.sales };
    case "repeat_rate": return { value: ratio(p.repeaters, p.buyers), sample: p.buyers };
    case "cart_recovery_rate": return { value: ratio(p.recovered, p.carts), sample: p.carts };
    case "win_rate": return { value: ratio(p.won, p.won + p.lost), sample: p.won + p.lost };
    case "website_rate": return { value: ratio(p.answers, p.visits), sample: p.visits };
    case "refund_rate": return { value: ratio(p.refunds, p.orders), sample: p.orders };
  }
}
/** Trailing 14 days, used for proposal baselines and follow-up measurements. */
export async function metricValue(workspaceId: string, m: MetricKey, now = new Date()) {
  return readMetric(await periodStats(workspaceId, new Date(now.getTime() - 14 * 86400_000), now, await primaryCurrency(workspaceId)), m).value;
}

export const fmtMetric = (m: MetricKey, v: number | null, currency: string | null) => v === null ? "—" : isRate(m) ? `${(v * 100).toFixed(1)}%` : m === "revenue" || m === "average_order" ? money(v, currency) : v.toLocaleString("en-GB");
export function money(v: number, currency: string | null) {
  const digits = Math.abs(v) >= 1000 || Number.isInteger(v) ? 0 : 2;
  return currency ? new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v) : v.toLocaleString("en-GB", { maximumFractionDigits: digits });
}

export async function dailySeries(workspaceId: string, tz: string, days: number, currency: string | null) {
  return q<{ day: string; revenue: number; attributed: number }>(
    `SELECT to_char(d.day,'YYYY-MM-DD') AS day, COALESCE(sum(v.revenue),0)::float8 revenue, COALESCE(sum(v.revenue) FILTER (WHERE v.attribution_basis<>'none'),0)::float8 attributed
       FROM generate_series((now() AT TIME ZONE $2)::date - ($3::int - 1), (now() AT TIME ZONE $2)::date, interval '1 day') d(day)
       LEFT JOIN conversions v ON v.workspace_id=$1 AND v.currency=$4 AND (v.occurred_at AT TIME ZONE $2)::date = d.day::date AND NOT EXISTS (SELECT 1 FROM commerce_orders o WHERE o.workspace_id=v.workspace_id AND v.external_ref='order:'||o.external_ref AND o.status<>'paid')
      GROUP BY d.day ORDER BY d.day`, [workspaceId, tz, days, currency]);
}
