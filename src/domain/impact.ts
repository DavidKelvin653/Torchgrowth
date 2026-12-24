import { q } from "@/lib/db";
import { dailySeries, periodStats, primaryCurrency } from "./metrics";

/** Minutes a person would typically need. Torch's own estimates, shown to the owner next to the total. */
export const MINUTES: Record<string, number> = { post: 25, mission_task: 30, reply: 5, report: 20 };

export async function impactReport(workspaceId: string, tz: string, days = 30, now = new Date()) {
  const currency = await primaryCurrency(workspaceId);
  const from = new Date(+now - days * 86400_000), before = new Date(+from - days * 86400_000);
  const [cur, prev, series, work, done, other] = await Promise.all([
    periodStats(workspaceId, from, now, currency), periodStats(workspaceId, before, from, currency), dailySeries(workspaceId, tz, days, currency),
    q<{ kind: string; n: number }>(`SELECT 'post' kind, count(*)::int n FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND p.created_at >= $2 AND r.generator ? 'agent' UNION ALL SELECT 'mission_task', count(*)::int FROM mission_tasks WHERE workspace_id=$1 AND status='done' AND finished_at >= $2 UNION ALL SELECT 'report', count(*)::int FROM growth_reports WHERE workspace_id=$1 AND created_at >= $2`, [workspaceId, from]),
    q<{ title: string; metric: string | null; baseline: string | null; measured: string | null }>(`SELECT title, metric, baseline::text, measured::text FROM proposals WHERE workspace_id=$1 AND status='executed' AND measured_at IS NOT NULL ORDER BY measured_at DESC LIMIT 8`, [workspaceId]),
    q<{ currency: string; total: string }>(`SELECT currency, sum(revenue)::text total FROM conversions WHERE workspace_id=$1 AND occurred_at >= $2 AND currency IS NOT NULL AND currency IS DISTINCT FROM $3 GROUP BY currency`, [workspaceId, from, currency]),
  ]);
  const spend = cur.costs + cur.adSpend;
  const r = (a: number, b: number) => (b > 0 ? a / b : null);
  return { days, currency, cur, prev, series, spend, revenueChange: prev.revenue > 0 ? (cur.revenue - prev.revenue) / prev.revenue : null, costPerSale: r(spend, cur.attributedSales), returnOnAds: cur.adRevenue > 0 ? r(cur.adRevenue, cur.adSpend) : null,
    work, minutesSaved: work.reduce((n, w) => n + w.n * (MINUTES[w.kind] ?? 0), 0), measured: done, otherCurrencies: other.map((o) => ({ currency: o.currency, total: Number(o.total) })) };
}
