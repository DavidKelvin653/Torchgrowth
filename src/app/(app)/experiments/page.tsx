import Link from "next/link";
import { CalendarClock, FlaskConical, Type, Video } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { growthInsights, listExperiments, METRIC_LABEL, VARIABLE_LABEL } from "@/domain/growth";
import { listFindings } from "@/domain/bots/runtime";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { FindingsList } from "@/components/findings";
import { ExperimentActions, NewExperiment } from "./forms";

export const metadata = { title: "Growth Lab" };
const pct = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(d)}%`);
const TONE: Record<string, "ok" | "bad" | "info" | undefined> = { concluded: "ok", inconclusive: undefined, running: "info", draft: undefined, cancelled: "bad" };

type B = { label: string; n: number; medianEngagementRate: number | null };
function Buckets({ rows, min, fmt = (b: B) => pct(b.medianEngagementRate) }: { rows: B[]; min: number; fmt?: (b: B) => string }) {
  if (!rows.length) return <p className="text-xs text-muted">No data yet.</p>;
  const max = Math.max(...rows.map((r) => r.medianEngagementRate ?? 0), 1e-9);
  return <ul className="space-y-1.5 text-sm">{rows.map((r) => (
    <li key={r.label}><div className="flex justify-between gap-2"><span>{r.label}</span><span className={`text-xs ${r.n < min ? "text-muted" : ""}`}>{fmt(r)} · n={r.n}{r.n < min ? " (too few)" : ""}</span></div>
      <div className="progress mt-1"><span style={{ width: `${((r.medianEngagementRate ?? 0) / max) * 100}%`, opacity: r.n < min ? 0.35 : 1 }} /></div></li>
  ))}</ul>;
}

export default async function GrowthLab() {
  const { ws } = await requireWs();
  const [experiments, insights, trends] = await Promise.all([
    listExperiments(ws.id), growthInsights(ws.id, ws.timezone),
    listFindings(ws.id, { kinds: ["trend_match", "emerging_topic", "unanswered_question", "competitor_upload", "competitor_growth"] }),
  ]);
  const posts = await q<{ id: string; status: string; provider: string; caption: string; created_at: Date }>(
    `SELECT p.id, p.status, c.provider, COALESCE(r.caption,'') caption, p.created_at FROM posts p JOIN social_connections c ON c.id=p.connection_id LEFT JOIN post_revisions r ON r.id=p.latest_revision_id
      WHERE p.workspace_id=$1 AND p.status NOT IN ('REJECTED','CANCELLED') AND p.created_at > now() - interval '60 days'
        AND NOT EXISTS (SELECT 1 FROM growth_experiment_posts g WHERE g.post_id=p.id) ORDER BY p.created_at DESC LIMIT 80`, [ws.id]);
  return (
    <>
      <PageHeader title="Growth Lab" subtitle="Evidence-based organic growth: test one change at a time on real posts, judge it on real platform metrics, and keep what works. Torch never buys engagement, automates follows or messages people." />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardTitle icon={<FlaskConical size={20} />} title="Experiments" subtitle="A winner is declared only when the difference is statistically significant (two-proportion z-test, p < 0.05 corrected for the number of arms). Results update hourly once posts are published and their metrics have matured." />
            {experiments.length ? <ul className="space-y-3">{experiments.map((e) => (
              <li key={e.id} className="rounded-[12px] border border-line p-3">
                <div className="flex flex-wrap items-center gap-2"><b className="min-w-0 break-words">{e.name}</b><Badge tone={TONE[e.status]}>{e.status}</Badge><Badge>{VARIABLE_LABEL[e.variable]}</Badge><Badge>{METRIC_LABEL[e.metric]}</Badge><span className="text-xs text-muted">{e.provider} · {fmtDate(e.created_at, ws.timezone, false)}</span></div>
                <p className="mt-1 text-sm text-muted">{e.hypothesis}</p>
                {e.result && <p className="mt-2 text-sm"><b>{e.result.confidence === "significant" ? "Result: " : e.result.confidence === "directional" ? "Directional: " : "So far: "}</b>{e.result.verdict}</p>}
                <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[420px] text-left text-sm">
                  <thead className="text-xs text-muted"><tr><th className="py-1">Arm</th><th>Posts</th><th>Published</th><th>Measured</th><th>Exposure</th><th>{METRIC_LABEL[e.metric]}</th></tr></thead>
                  <tbody className="divide-y divide-line">{[...new Set(e.posts.map((p) => p.arm))].map((arm) => {
                    const s = e.result?.arms.find((a) => a.arm === arm);
                    const ps = e.posts.filter((p) => p.arm === arm);
                    return <tr key={arm} className={e.result?.winner === arm ? "text-ok" : ""}><td className="py-1 font-semibold">{arm}{ps[0]?.note ? <span className="ml-1 font-normal text-muted">{ps[0].note}</span> : null}</td><td>{ps.map((p, k) => <Link key={p.post_id} className="mr-1 text-ember underline" href={`/posts/${p.post_id}`}>{k + 1}</Link>)}</td>
                      <td>{s?.published ?? 0}</td><td>{s?.matured ?? 0}</td><td>{s?.exposure ?? "—"}</td><td>{s?.value == null ? "—" : e.metric === "views" ? Math.round(s.value) : e.metric === "avg_view_pct" ? `${s.value.toFixed(0)}%` : pct(s.value, 2)}</td></tr>;
                  })}</tbody></table></div>
                {["draft", "running"].includes(e.status) && <ExperimentActions id={e.id} />}
              </li>
            ))}</ul> : <Empty title="No experiments yet">Create two or more variations of a post (different angle, hook, caption, thumbnail or time), then group them here. Each variant still needs your approval before it is published.</Empty>}
          </Card>
          <Card>
            <CardTitle title="New experiment" subtitle="Pick posts from one platform and assign each to an arm. Variants must be genuinely different content; posting duplicates can break platform rules." />
            {posts.length >= 2 ? <NewExperiment posts={posts.map((p) => ({ id: p.id, status: p.status, provider: p.provider, caption: p.caption.slice(0, 90), created: fmtDate(p.created_at, ws.timezone, false) }))} />
              : <Empty title="Not enough posts">Create post drafts in the Content Studio, or ask Torch Creative for variations, then come back.</Empty>}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          {insights.platforms.length ? insights.platforms.map((p) => (
            <Card key={p.platform}>
              <CardTitle icon={<CalendarClock size={20} />} title={`${p.platform}: when to post`} subtitle={`${p.posts} measured posts, 180 days, ${ws.timezone}. Median engagement rate.`} />
              <p className="mb-2 text-sm">{p.timing.bestDaypart ? <>Best so far: <b>{p.timing.bestDaypart.label}</b>{p.timing.bestDay ? <> on <b>{p.timing.bestDay.label}</b></> : null}.</> : `Needs ${insights.minSample}+ posts in a time slot before recommending one.`}
                {p.timing.untestedDayparts.length > 0 && <span className="text-muted"> Untested: {p.timing.untestedDayparts.join(", ")}.</span>}</p>
              <Buckets rows={p.timing.byDaypart} min={insights.minSample} />
              <div className="mt-3"><CardTitle icon={<Type size={18} />} title="Captions" /></div>
              <Buckets rows={p.captions.byLength.map((b) => ({ ...b, label: `${b.label} characters` }))} min={insights.minSample} />
              <div className="mt-2"><Buckets rows={p.captions.question} min={insights.minSample} /></div>
              {p.retention && <><div className="mt-3"><CardTitle icon={<Video size={18} />} title="Video retention" subtitle={`Median ${p.retention.medianAvgViewPct?.toFixed(0)}% viewed across ${p.retention.videos} videos`} /></div>
                <Buckets rows={p.retention.byDuration.map((b) => ({ label: b.label, n: b.n, medianEngagementRate: b.medianAvgViewPct }))} min={insights.minSample} fmt={(b) => `${b.medianEngagementRate?.toFixed(0)}% viewed`} />
                <p className="mt-2 text-xs text-muted">Lowest: {p.retention.lowest.map((x) => `"${x.caption}" ${x.avgViewPct?.toFixed(0)}%`).join(" · ")}</p></>}
            </Card>
          )) : <Card><Empty title="No measured posts yet">Timing, caption and retention patterns appear once published posts have metrics (from the platform API or entered by you). Simulated posts are never counted.</Empty></Card>}
          <Card>
            <CardTitle title="Trends, competitors and audience questions" subtitle="From the Trends, Competitor and Feedback bots (official APIs only)." />
            <FindingsList items={trends.slice(0, 8)} empty="No trend or competitor findings yet. Enable the bots in Tracking Bots." />
          </Card>
        </div>
      </div>
    </>
  );
}
