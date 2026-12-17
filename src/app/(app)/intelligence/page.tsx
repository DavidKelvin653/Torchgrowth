import Link from "next/link";
import { Brain, Gauge, Megaphone } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { growthIntelligence } from "@/domain/intelligence";
import { listFindings } from "@/domain/bots/runtime";
import { Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { FindingsList } from "@/components/findings";
import { VariationsForm } from "./variations";

export const metadata = { title: "Growth Intelligence" };
const pct = (x: number | null | undefined) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(1)}%`);

export default async function IntelligencePage() {
  const { ws } = await requireWs();
  const gi = await growthIntelligence(ws.id, ws.timezone);
  const alerts = await listFindings(ws.id, { kinds: ["decline", "retention", "negative_sentiment", "low_roas", "clicks_no_sales", "strategy_summary"] });
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  const conns = await q<{ id: string; name: string }>(`SELECT id, COALESCE(display_name, provider) || CASE WHEN provider='mock' THEN ' (MOCK)' ELSE '' END AS name FROM social_connections WHERE workspace_id=$1 AND provider IN ('linkedin','mock') AND status='ACTIVE'`, [ws.id]);
  return (
    <>
      <PageHeader title="Growth Intelligence" subtitle="What is working, what is slipping and what to try next. Computed from your real published posts, metrics and conversions only." />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle icon={<Gauge size={20} />} title="By platform (90 days)" subtitle="Engagement = (reactions + comments + shares + saves) ÷ impressions (views or reach for video)." />
          {gi.platforms.length ? (
            <div className="overflow-x-auto"><table className="w-full min-w-[460px] text-left text-sm">
              <thead className="text-xs text-muted"><tr><th className="py-1.5">Platform</th><th>Posts</th><th>Median engagement</th><th>Best hour ({ws.timezone})</th><th>Avg. retention</th></tr></thead>
              <tbody className="divide-y divide-line">{gi.platforms.map((p) => (
                <tr key={p.platform}><td className="py-1.5 font-semibold">{p.platform}</td><td>{p.posts}</td><td>{pct(p.medianEngagementRate)}</td>
                  <td>{p.bestHour ? `${p.bestHour.hour} (${pct(p.bestHour.median)}, n=${p.bestHour.n})` : "needs 3+ posts per hour"}</td><td>{p.avgRetentionPct === null ? "—" : `${p.avgRetentionPct.toFixed(0)}%`}</td></tr>
              ))}</tbody></table></div>
          ) : <Empty title="No posts with metrics yet">Metrics arrive from platform APIs (where permitted) or figures you enter on a published post.</Empty>}
        </Card>
        <Card>
          <CardTitle icon={<Brain size={20} />} title="Content angles (learning)" subtitle="Thompson-sampling estimates from engagement and your approvals." />
          <ul className="space-y-2 text-sm">{gi.optimizer.arms.map((a) => (
            <li key={a.angle}><div className="flex justify-between gap-2"><span>{a.angle}</span><span className="text-xs text-muted">n={a.n} · {Math.round(a.probBest * 100)}% chance best</span></div>
              <div className="progress mt-1"><span style={{ width: `${a.probBest * 100}%`, opacity: a.n ? 1 : 0.35 }} /></div></li>
          ))}</ul>
        </Card>
        <Card className="xl:col-span-2">
          <CardTitle icon={<Megaphone size={20} />} title="Campaign effectiveness" subtitle="Clicks and sales come from Torch tracked links attached to campaign posts (bot clicks excluded)." />
          {gi.campaigns.length ? (
            <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm">
              <thead className="text-xs text-muted"><tr><th className="py-1.5">Campaign</th><th>Status</th><th>Posts</th><th>Published (real)</th><th>Median engagement</th><th>Clicks</th><th>Sales</th><th>Revenue</th></tr></thead>
              <tbody className="divide-y divide-line">{gi.campaigns.map((c) => (
                <tr key={c.id}><td className="py-1.5"><Link className="hover:text-ember" href={`/campaigns/${c.id}`}>{c.name}</Link></td><td>{c.status.toLowerCase()}</td><td>{c.posts}</td><td>{c.published}</td><td>{pct(c.medianEngagementRate)}</td><td>{c.clicks}</td><td>{c.conversions}</td><td>{c.revenue.toLocaleString("en-GB")}</td></tr>
              ))}</tbody></table></div>
          ) : <p className="text-sm text-muted">No campaigns yet.</p>}
        </Card>
        <Card>
          <CardTitle title="Alerts and strategy" subtitle="Declines, weak retention, sentiment and the weekly strategy summary." />
          <FindingsList items={alerts} empty="Nothing flagged. Turn on Performance, Feedback, Conversion and Strategy bots for continuous checks." />
        </Card>
        <Card className="ember-glow">
          <CardTitle title="Prepare an experiment" subtitle="Creates 2–3 variants of a post with different angles, from approved facts. They wait for your approval and are never scheduled automatically." />
          {products.length && conns.length ? <VariationsForm products={products} connections={conns} /> : <p className="text-sm text-muted">Needs a product with approved facts and a confirmed LinkedIn (or mock) account.</p>}
        </Card>
      </div>
    </>
  );
}
