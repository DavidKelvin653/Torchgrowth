import { q, q1 } from "@/lib/db";
import { channelOf } from "./screens";
import type { Month, Week } from "./plan-math";

/** One month's advertising money, split by channel, and what the same money brought before. A plan: nothing is spent because of it. */
type Ws = { id: string; timezone: string };

/** Ad spend, views and clicks of each week, for each channel, from the Ads Manager and from results that were typed in. */
export async function weeks(ws: Ws, currency: string, days = 120): Promise<Week[]> {
  const rows = await q<Omit<Week, "key"> & { platform: string }>(`SELECT platform, week::text, sum(spend)::float8 spend, sum(views)::float8 views, sum(clicks)::float8 clicks FROM (
      SELECT c.platform, date_trunc('week', d.day)::date week, d.spend, COALESCE(d.impressions,0) views, COALESCE(d.clicks,0) clicks FROM ad_days d JOIN ad_campaigns c ON c.id=d.campaign_id WHERE d.workspace_id=$1 AND c.channel<>'practice' AND c.currency=$2 AND d.day > (now() AT TIME ZONE $4)::date - $3::int
      UNION ALL SELECT b.platform, date_trunc('week', r.period_end)::date, r.spend, COALESCE(r.impressions,0), COALESCE(r.clicks,0) FROM ad_results r JOIN ad_budget_plans b ON b.id=r.plan_id WHERE r.workspace_id=$1 AND b.currency=$2 AND r.period_end > (now() AT TIME ZONE $4)::date - $3::int) x
    GROUP BY 1, 2 HAVING sum(spend) > 0`, [ws.id, currency, days, ws.timezone]);
  const m = new Map<string, Week>(); for (const r of rows) { const { key } = channelOf(r.platform), k = `${key}|${r.week}`, x = m.get(k) ?? { key, week: r.week, spend: 0, views: 0, clicks: 0 }; x.spend += r.spend; x.views += r.views; x.clicks += r.clicks; m.set(k, x); } return [...m.values()].sort((a, b) => a.week.localeCompare(b.week));
}
const M = `to_char(month,'YYYY-MM') "month", currency, total::float8, shares`;
export const monthOf = (ws: string, month: string) => q1<Month>(`SELECT ${M} FROM ad_months WHERE workspace_id=$1 AND month=$2::date`, [ws, `${month}-01`]);
export const months = (ws: string) => q<Month>(`SELECT ${M} FROM ad_months WHERE workspace_id=$1 ORDER BY month DESC LIMIT 24`, [ws]);
/** What was really spent in each month and channel. */
export async function spentBy(ws: Ws, currency: string, from: string): Promise<{ month: string; key: string; day: string; spend: number }[]> {
  return (await q<{ month: string; day: string; platform: string; spend: number }>(`SELECT to_char(day,'YYYY-MM') "month", day::text, platform, sum(spend)::float8 spend FROM (SELECT d.day, c.platform, d.spend FROM ad_days d JOIN ad_campaigns c ON c.id=d.campaign_id WHERE d.workspace_id=$1 AND c.channel<>'practice' AND c.currency=$2
      UNION ALL SELECT r.period_end, b.platform, r.spend FROM ad_results r JOIN ad_budget_plans b ON b.id=r.plan_id WHERE r.workspace_id=$1 AND b.currency=$2) x WHERE day >= $3::date GROUP BY day, platform HAVING sum(spend) > 0`, [ws.id, currency, from])).map((r) => ({ month: r.month, day: r.day, key: channelOf(r.platform).key, spend: r.spend }));
}
