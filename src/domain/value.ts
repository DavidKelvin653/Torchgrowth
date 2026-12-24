import { q, q1 } from "@/lib/db";
import { primaryCurrency } from "./metrics";

/**
 * Customer value and churn risk from paid orders. Deliberately simple and explainable: a customer is late compared with
 * their own usual gap between orders (three or more orders) or the shop's typical gap (two or fewer). It is a rule, not a
 * trained prediction, and it needs MIN_GAPS observed repeat gaps before it says anything.
 */
export const MIN_GAPS = 20, MIN_COHORT = 30;
export type Risk = "on_time" | "late" | "likely_lost";
export type Valued = { id: string; name: string | null; email: string | null; orders: number; value: number; last: Date; days: number; gap: number; own: boolean; risk: Risk; consent: boolean };
export const riskOf = (days: number, gap: number): Risk => (days > gap * 3 ? "likely_lost" : days > gap * 1.5 ? "late" : "on_time");

export async function customerValue(workspaceId: string, limit = 100) {
  const currency = await primaryCurrency(workspaceId);
  const typical = (await q1<{ n: number; gap: number | null }>(
    `SELECT count(*)::int n, percentile_cont(0.5) WITHIN GROUP (ORDER BY gap)::float8 gap FROM (SELECT extract(epoch FROM occurred_at - lag(occurred_at) OVER (PARTITION BY contact_id ORDER BY occurred_at))/86400 gap FROM commerce_orders WHERE workspace_id=$1 AND status='paid' AND contact_id IS NOT NULL) x WHERE gap >= 1`, [workspaceId]))!;
  // What customers were worth in their first year: only customers known for a full year count.
  const cohort = (await q1<{ n: number; avg: number | null }>(
    `SELECT count(*)::int n, avg(v)::float8 AS avg FROM (SELECT sum(total) FILTER (WHERE occurred_at < first + interval '365 days') v FROM (SELECT contact_id, total, occurred_at, min(occurred_at) OVER (PARTITION BY contact_id) first FROM commerce_orders WHERE workspace_id=$1 AND status='paid' AND contact_id IS NOT NULL AND currency=$2) o WHERE first < now() - interval '365 days' GROUP BY contact_id) c`, [workspaceId, currency]))!;
  const base = { currency, typicalGap: typical.n >= MIN_GAPS ? Math.max(1, typical.gap!) : null, gaps: typical.n, firstYearValue: cohort.n >= MIN_COHORT ? cohort.avg : null, cohort: cohort.n };
  const rows = await q<{ id: string; name: string | null; email: string | null; orders: number; value: number; last: Date; days: number; own_gap: number | null; consent: boolean }>(
    `SELECT c.id, c.name, c.email, count(*)::int orders, COALESCE(sum(o.total) FILTER (WHERE o.currency=$2),0)::float8 value, max(o.occurred_at) last, (extract(epoch FROM now()-max(o.occurred_at))/86400)::float8 days,
        CASE WHEN count(*) >= 3 THEN (extract(epoch FROM max(o.occurred_at)-min(o.occurred_at))/86400/(count(*)-1))::float8 END own_gap,
        (SELECT k.status='granted' FROM consents k WHERE k.contact_id=c.id AND k.channel='email' AND k.purpose='marketing' ORDER BY k.recorded_at DESC LIMIT 1) IS TRUE AND NOT EXISTS (SELECT 1 FROM suppressions x WHERE x.workspace_id=c.workspace_id AND x.channel='email' AND x.address=c.email) consent
       FROM contacts c JOIN commerce_orders o ON o.contact_id=c.id AND o.status='paid' WHERE c.workspace_id=$1 GROUP BY c.id ORDER BY value DESC, c.id LIMIT $3`, [workspaceId, currency, limit]);
  const customers: Valued[] = base.typicalGap === null ? [] : rows.map((r) => { const own = r.own_gap !== null && r.own_gap >= 1, gap = own ? r.own_gap! : base.typicalGap!; return { id: r.id, name: r.name, email: r.email, orders: r.orders, value: r.value, last: r.last, days: Math.floor(r.days), gap: Math.round(gap), own, risk: riskOf(r.days, gap), consent: r.consent }; });
  const top = rows.map((r) => ({ id: r.id, name: r.name, email: r.email, orders: r.orders, value: r.value, last: r.last }));
  return { ...base, customers, top };
}
