import Link from "next/link";
import { BarChart3, Info } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { analyticsSummary, ANALYTICS_SCOPE } from "@/domain/analytics";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";

export const metadata = { title: "Analytics" };

const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);
const n = (x: number | null) => (x === null ? "—" : x.toLocaleString("en-GB"));
const ANGLE_LABEL: Record<string, string> = { "book-feature": "Book / product feature", "educational-insight": "Educational insight", "practical-tip": "Practical tip", "product-benefit": "Product benefit", "problem-solution": "Problem → solution", "factual-offer": "Factual offer", "professional-cta": "Professional CTA" };

function GroupTable({ title, rows, label }: { title: string; rows: { key: string; posts: number; impressions: number; engagementRate: number | null }[]; label?: (k: string) => string }) {
  const max = Math.max(0.0001, ...rows.map((r) => r.engagementRate ?? 0));
  return (
    <Card>
      <CardTitle title={title} subtitle="Engagement rate = (reactions + comments + reshares) ÷ impressions. n = posts with metrics." />
      {rows.length ? (
        <ul className="space-y-2.5 text-sm">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex justify-between gap-2"><span>{label ? label(r.key) : r.key}</span><span className="text-muted">{pct(r.engagementRate)} · n={r.posts}{r.posts < 3 ? " (too few to compare)" : ""}</span></div>
              <div className="progress mt-1"><span style={{ width: `${((r.engagementRate ?? 0) / max) * 100}%`, opacity: r.posts < 3 ? 0.45 : 1 }} /></div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No posts with metrics yet.</p>}
    </Card>
  );
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { ws } = await requireWs();
  const days = [30, 90, 365].includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 90;
  const s = await analyticsSummary(ws.id, ws.timezone, days);
  const scoped = await q<{ display_name: string | null; has: boolean; last_check_detail: string | null }>(
    `SELECT display_name, $2 = ANY(scopes) AS has, last_check_detail FROM social_connections WHERE workspace_id=$1 AND status='ACTIVE' AND provider='linkedin'`, [ws.id, ANALYTICS_SCOPE]);
  return (
    <>
      <PageHeader title="Analytics" subtitle="Real post performance only: from LinkedIn's analytics API where permitted, or figures you copy from LinkedIn. Nothing is estimated."
        action={<nav aria-label="Period" className="flex gap-2">{[30, 90, 365].map((d) => <Link key={d} href={`/analytics?days=${d}`} aria-current={d === days ? "page" : undefined} className={`flex min-h-10 items-center rounded-full border px-4 text-sm font-semibold ${d === days ? "border-ember bg-ember/15 text-ember" : "border-line text-muted"}`}>{d === 365 ? "1 year" : `${d} days`}</Link>)}</nav>} />

      <Card className="mb-4">
        <CardTitle icon={<Info size={20} />} title="Where the numbers come from" />
        <ul className="space-y-1 text-sm text-muted">
          {scoped.length ? scoped.map((c, i) => (
            <li key={i}><b className="text-fg">{c.display_name ?? "LinkedIn account"}</b>: {c.has ? "automatic collection is on (snapshots at 1h, 24h, 72h and 7 days after posting)" : `automatic collection is off; the app was not granted ${ANALYTICS_SCOPE}`}{c.last_check_detail ? ` · ${c.last_check_detail}` : ""}</li>
          )) : <li>No live LinkedIn account connected yet. Mock posts are never counted.</li>}
          <li>Without that permission, open a published post here and enter the figures shown in LinkedIn&apos;s own post analytics. They are labelled &quot;owner-entered&quot;.</li>
        </ul>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Published (real)", n(s.publishedPosts)], ["With metrics", `${s.postsWithMetrics} (${s.providerSourced} API · ${s.ownerEntered} owner)`], ["Impressions / views", n(s.totals.impressions)], ["Engagement rate", pct(s.engagementRate)]].map(([l, v]) => (
          <div key={l} className="card p-4"><p className="tile-figure font-extrabold">{v}</p><p className="mt-1 text-sm text-muted">{l}</p></div>
        ))}
      </div>

      {s.postsWithMetrics === 0 ? (
        <div className="mt-4"><Empty title="No performance data yet">Analytics appear once published posts have metrics. <Link href="/history" className="text-ember underline">Open a published post</Link> to add figures from LinkedIn.</Empty></div>
      ) : (
        <>
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <GroupTable title="By content angle" rows={s.byAngle} label={(k) => ANGLE_LABEL[k] ?? k} />
            <GroupTable title="By format" rows={s.byFormat} />
            <GroupTable title={`By posting hour (${ws.timezone})`} rows={s.byHour} />
          </div>
          <Card className="mt-4">
            <CardTitle icon={<BarChart3 size={20} />} title="Posts" subtitle={`Median engagement rate: ${pct(s.medianEngagementRate)}`} />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs text-muted"><tr><th className="py-2 font-semibold">Post</th><th>Impressions</th><th>Reactions</th><th>Comments</th><th>Reshares</th><th>Eng. rate</th><th>Source</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {s.posts.map((p) => (
                    <tr key={p.postId}>
                      <td className="max-w-[280px] py-2"><Link href={`/posts/${p.postId}`} className="line-clamp-1 hover:text-ember">{p.caption}</Link><span className="text-xs text-muted">{fmtDate(p.acceptedAt, ws.timezone)}</span></td>
                      <td>{n(p.impressions)}</td><td>{n(p.reactions)}</td><td>{n(p.comments)}</td><td>{n(p.reshares)}</td><td>{pct(p.engagementRate)}</td>
                      <td><Badge tone={p.source === "provider_api" ? "ok" : "info"}>{p.source === "provider_api" ? "LinkedIn API" : "owner-entered"}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
