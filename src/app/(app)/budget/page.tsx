import { DateTime } from "luxon";
import Link from "next/link";
import { Calculator, ShieldCheck } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { computePlan, type PlanInput, type ResultRow } from "@/domain/budget";
import { Badge, Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { DeletePlan, NewPlanForm, PromotionPreview, ResultForm } from "./forms";
import { CapabilityBadge } from "@/components/ui";
import { oauthProvider } from "@/providers/oauth";
import { youtubeAudience } from "@/domain/intelligence";
import { q1 } from "@/lib/db";

export const metadata = { title: "Budget Planner" };

export default async function BudgetPage() {
  const { ws } = await requireWs();
  const plans = await q<PlanInput & { id: string; name: string; platform: string; currency: string }>(`SELECT * FROM ad_budget_plans WHERE workspace_id=$1 ORDER BY created_at DESC`, [ws.id]);
  const results = await q<ResultRow & { plan_id: string; period_start: string; period_end: string }>(`SELECT * FROM ad_results WHERE workspace_id=$1 ORDER BY period_start`, [ws.id]);
  const today = DateTime.now().setZone(ws.timezone).toISODate()!;
  const gads = oauthProvider("google_ads");
  const gadsConn = await q1<{ display_name: string | null; status: string }>(`SELECT display_name, status FROM social_connections WHERE workspace_id=$1 AND provider='google_ads' AND status <> 'DISCONNECTED' LIMIT 1`, [ws.id]);
  const audience = await youtubeAudience(ws.id).catch((e: Error) => ({ error: e.message }));
  const promo = await q<{ id: string; caption: string; media_asset_id: string | null; media_kind: string | null; provider: string; display_name: string | null }>(
    `SELECT p.id, r.caption, r.media_asset_id, a.kind media_kind, c.provider, c.display_name FROM publications pb JOIN posts p ON p.id=pb.post_id JOIN post_revisions r ON r.id=pb.revision_id
       JOIN social_connections c ON c.id=pb.connection_id LEFT JOIN assets a ON a.id=r.media_asset_id WHERE pb.workspace_id=$1 ORDER BY pb.accepted_at DESC LIMIT 20`, [ws.id]);
  return (
    <>
      <PageHeader title="Budget Planner" subtitle="Plan paid promotion, check affordability, ROAS and pacing, and understand your audience. Calculations use only your numbers and real results." />
      <Card className="mb-4 ember-glow">
        <CardTitle icon={<ShieldCheck size={20} />} title="You stay in control of ad money" />
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm"><b>Google Ads reporting</b><CapabilityBadge status={!gads.configured() ? "not_configured" : gadsConn ? (gadsConn.status === "ACTIVE" ? "connected" : "permission_restricted") : "needs_connection"} />
          <Link href="/promote" className="ml-3 underline underline-offset-2">Ads on Facebook and Instagram are in the Ads Manager</Link></div>
        <p className="text-sm text-muted">You pay the platforms directly; Torch never holds advertising money. This planner works out what you can afford and whether it pays. To create ads and stop weak ones, use the Ads Manager.</p>
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-4">
          {plans.length ? plans.map((p) => {
            const rs = results.filter((r) => r.plan_id === p.id);
            const c = computePlan(p, rs, today);
            const money = (x: number | null) => (x === null ? "—" : `${p.currency} ${x.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`);
            const src = (s: string | null) => (s ? <span className="text-xs text-muted"> ({s})</span> : null);
            return (
              <Card key={p.id}>
                <CardTitle icon={<Calculator size={20} />} title={p.name} subtitle={`${p.platform} · ${p.objective} · ${p.starts_on} → ${p.ends_on} (${c.days} days)`}
                  action={<Badge tone={c.pacing === "overspending" ? "bad" : c.pacing === "underspending" ? "warn" : c.pacing === "on track" ? "ok" : "muted"}>{c.pacing}</Badge>} />
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div><dt className="text-muted">Total budget</dt><dd className="font-semibold">{money(Number(p.total_budget))}</dd></div>
                  <div><dt className="text-muted">Daily budget</dt><dd className="font-semibold">{money(c.dailyBudget)}</dd></div>
                  <div><dt className="text-muted">Spent (recorded)</dt><dd className="font-semibold">{money(c.spent)}</dd></div>
                  <div><dt className="text-muted">Expected by today</dt><dd className="font-semibold">{money(c.expectedSpend)}</dd></div>
                  <div><dt className="text-muted">Cost per click</dt><dd className="font-semibold">{money(c.cpc.value)}{src(c.cpc.source)}</dd></div>
                  <div><dt className="text-muted">Cost per 1,000 views</dt><dd className="font-semibold">{money(c.cpm.value)}{src(c.cpm.source)}</dd></div>
                  <div><dt className="text-muted">Conversion rate</dt><dd className="font-semibold">{c.cvrPct.value === null ? "—" : `${c.cvrPct.value.toFixed(2)}%`}{src(c.cvrPct.source)}</dd></div>
                  <div><dt className="text-muted">Cost per sale</dt><dd className="font-semibold">{money(c.cpa)}</dd></div>
                  <div><dt className="text-muted">Projected clicks</dt><dd className="font-semibold">{c.projected.clicks?.toLocaleString("en-GB") ?? "—"}</dd></div>
                  <div><dt className="text-muted">Projected views</dt><dd className="font-semibold">{c.projected.impressions?.toLocaleString("en-GB") ?? "—"}</dd></div>
                  <div><dt className="text-muted">Projected sales</dt><dd className="font-semibold">{c.projected.conversions?.toLocaleString("en-GB") ?? "—"}</dd></div>
                  <div><dt className="text-muted">Max affordable CPC</dt><dd className="font-semibold">{money(c.maxAffordableCpc)}</dd></div>
                  <div><dt className="text-muted">Revenue recorded</dt><dd className="font-semibold">{money(c.actual.revenue)}</dd></div>
                  <div><dt className="text-muted">ROAS</dt><dd className="font-semibold">{c.roas === null ? "—" : c.roas.toFixed(2)}</dd></div>
                </dl>
                <p className="mt-2 text-xs text-muted">Projections are simple arithmetic on the numbers shown. Real platform results vary.</p>
                {c.needs.length > 0 && <p className="mt-3 rounded-[10px] border border-warn/40 bg-warn/10 p-3 text-sm">To calculate more, add: {c.needs.join("; ")}.</p>}
                {c.advice.map((a) => <p key={a} className="mt-3 rounded-[10px] border border-ember/40 bg-ember/10 p-3 text-sm">{a}</p>)}
                {rs.length > 0 && (
                  <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Recorded results ({rs.length})</summary>
                    <ul className="mt-2 divide-y divide-line">{rs.map((r, i) => <li key={i} className="py-1.5 text-muted">{r.period_start} → {r.period_end}: spend {money(Number(r.spend))}, {r.impressions ?? "—"} views, {r.clicks ?? "—"} clicks, {r.conversions ?? "—"} sales</li>)}</ul>
                  </details>
                )}
                <div className="mt-4 border-t border-line pt-4"><ResultForm planId={p.id} currency={p.currency} /></div>
                <div className="mt-3"><DeletePlan id={p.id} /></div>
              </Card>
            );
          }) : <Empty title="No budget plans yet">Create one to work out a daily budget and the most you can pay per click and still profit.</Empty>}
        </div>
        <div className="space-y-4">
          <NewPlanForm today={today} />
          <Card>
            <CardTitle title="Audience (YouTube, last 90 days)" subtitle="From the YouTube Analytics API. No estimates." />
            {audience === null ? <p className="text-sm text-muted">Connect a YouTube channel to see real audience data.</p>
              : "error" in audience ? <p className="text-sm text-warn">{audience.error}</p>
              : audience.demographics.length === 0 ? <p className="text-sm text-muted">YouTube has not reported audience data yet (it needs enough views).</p>
              : <>
                  <ul className="space-y-1 text-sm">{audience.demographics.slice(0, 8).map((d) => <li key={`${d.ageGroup}${d.gender}`}><div className="flex justify-between"><span>{d.ageGroup.replace("age", "")} · {d.gender}</span><span>{d.viewerPercentage.toFixed(1)}%</span></div><div className="progress mt-0.5"><span style={{ width: `${d.viewerPercentage}%` }} /></div></li>)}</ul>
                  <p className="mt-3 text-sm"><b>Top countries:</b> {audience.countries.map((c) => `${c.country} (${c.views.toLocaleString("en-GB")})`).join(", ")}</p>
                </>}
          </Card>
          <Card>
            <CardTitle title="Promotion preview" subtitle="How a published post would look as a promoted post, next to your plan. Preview only: create and fund the ad in the ad platform." />
            <PromotionPreview posts={promo} plans={plans.map((p) => { const c = computePlan(p, results.filter((r) => r.plan_id === p.id), today); return { id: p.id, name: p.name, currency: p.currency, daily: c.dailyBudget, clicks: c.projected.clicks, maxCpc: c.maxAffordableCpc }; })} />
          </Card>
        </div>
      </div>
    </>
  );
}
