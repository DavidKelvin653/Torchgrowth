import { DateTime } from "luxon";
import { q, q1 } from "@/lib/db";

/** Daily Growth Report built only from stored real data (publications, metrics, findings, conversions, ad results). */
export async function buildDailyReport(workspaceId: string, tz: string, localDate: string) {
  const start = DateTime.fromISO(localDate, { zone: tz }).startOf("day");
  const end = start.plus({ days: 1 });
  const [from, to] = [start.toJSDate(), end.toJSDate()];
  const published = await q<{ provider: string; n: number; mock: number }>(
    `SELECT provider, count(*)::int n, count(*) FILTER (WHERE is_mock)::int mock FROM publications WHERE workspace_id=$1 AND accepted_at >= $2 AND accepted_at < $3 GROUP BY provider`, [workspaceId, from, to]);
  const metrics = await q1<{ snapshots: number; exposure: string | null; engagements: string | null }>(
    `SELECT count(*)::int snapshots, sum(COALESCE(impressions, views, members_reached))::text exposure, sum(COALESCE(reactions,0)+COALESCE(comments,0)+COALESCE(reshares,0)+COALESCE(saves,0))::text engagements
       FROM post_metrics WHERE workspace_id=$1 AND captured_at >= $2 AND captured_at < $3`, [workspaceId, from, to]);
  const findings = await q<{ severity: string; n: number }>(`SELECT severity, count(*)::int n FROM bot_findings WHERE workspace_id=$1 AND status='open' GROUP BY severity`, [workspaceId]);
  const top = await q<{ bot: string; severity: string; title: string }>(
    `SELECT bot, severity, title FROM bot_findings WHERE workspace_id=$1 AND status='open' AND updated_at >= $2 ORDER BY CASE severity WHEN 'danger' THEN 0 WHEN 'warning' THEN 1 WHEN 'opportunity' THEN 2 ELSE 3 END, updated_at DESC LIMIT 8`, [workspaceId, from]);
  const conv = await q1<{ n: number; revenue: string | null }>(`SELECT count(*)::int n, sum(revenue)::text revenue FROM conversions WHERE workspace_id=$1 AND occurred_at >= $2 AND occurred_at < $3`, [workspaceId, from, to]);
  const clicks = await q1<{ n: number }>(`SELECT count(*)::int n FROM link_clicks c JOIN tracked_links l ON l.id=c.link_id WHERE l.workspace_id=$1 AND c.device <> 'bot' AND c.clicked_at >= $2 AND c.clicked_at < $3`, [workspaceId, from, to]);
  const ads = await q1<{ spend: string | null; revenue: string | null }>(`SELECT sum(r.spend)::text spend, sum(r.revenue)::text revenue FROM ad_results r WHERE r.workspace_id=$1 AND r.period_start <= $2::date AND r.period_end >= $2::date`, [workspaceId, localDate]);
  const next = await q<{ id: string; scheduled_at: Date; caption: string; provider: string }>(
    `SELECT p.id, p.scheduled_at, left(r.caption, 90) caption, c.provider FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections c ON c.id=p.connection_id
      WHERE p.workspace_id=$1 AND p.status IN ('SCHEDULED','RETRY_WAIT') AND p.scheduled_at >= $2 ORDER BY p.scheduled_at LIMIT 5`, [workspaceId, to]);
  return {
    date: localDate, timezone: tz,
    published: published.map((p) => ({ platform: p.provider, posts: p.n, mock: p.mock })),
    metrics: { snapshots: metrics?.snapshots ?? 0, exposure: Number(metrics?.exposure ?? 0), engagements: Number(metrics?.engagements ?? 0) },
    findings: Object.fromEntries(findings.map((f) => [f.severity, f.n])), topFindings: top,
    conversions: { count: conv?.n ?? 0, revenue: Number(conv?.revenue ?? 0), humanClicks: clicks?.n ?? 0 },
    ads: { spend: ads?.spend ? Number(ads.spend) : null, revenue: ads?.revenue ? Number(ads.revenue) : null },
    upcoming: next.map((n) => ({ id: n.id, at: n.scheduled_at.toISOString(), platform: n.provider, caption: n.caption })),
  };
}

/** Daily job: yesterday's report (workspace local date) for every active workspace. Idempotent. */
export async function generateDailyReports(now = new Date()) {
  const wss = await q<{ id: string; timezone: string }>(`SELECT id, timezone FROM workspaces WHERE status='ACTIVE'`);
  let n = 0;
  for (const w of wss) {
    const date = DateTime.fromJSDate(now, { zone: w.timezone }).minus({ days: 1 }).toISODate()!;
    const data = await buildDailyReport(w.id, w.timezone, date);
    await q(`INSERT INTO growth_reports(workspace_id, report_date, data) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, report_date) DO UPDATE SET data=EXCLUDED.data, created_at=now()`, [w.id, date, JSON.stringify(data)]);
    n++;
  }
  return n;
}
