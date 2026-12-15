import { DateTime } from "luxon";
import { Calculator, ShieldCheck } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { computePlan, type PlanInput, type ResultRow } from "@/domain/budget";
import { Badge, Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { DeletePlan, NewPlanForm, ResultForm } from "./forms";

export const metadata = { title: "Ad Budget Planner" };

export default async function BudgetPage() {
  const { ws } = await requireWs();
  const plans = await q<PlanInput & { id: string; name: string; platform: string; currency: string }>(`SELECT * FROM ad_budget_plans WHERE workspace_id=$1 ORDER BY created_at DESC`, [ws.id]);
  const results = await q<ResultRow & { plan_id: string; period_start: string; period_end: string }>(`SELECT * FROM ad_results WHERE workspace_id=$1 ORDER BY period_start`, [ws.id]);
  const today = DateTime.now().setZone(ws.timezone).toISODate()!;
  return (
    <>
      <PageHeader title="Ad Budget Planner" subtitle="Plan spend, check affordability and track pacing. Calculations use only your numbers and the real results you record." />
      <Card className="mb-4 ember-glow">
        <CardTitle icon={<ShieldCheck size={20} />} title="You stay in control of ad money" />
        <p className="text-sm text-muted">Torch Growth never holds, charges or spends advertising money. You pay LinkedIn, Meta, Google or TikTok directly in their own ad tools. This planner tells you how much you can afford and whether you are on pace. It does not launch ads.</p>
      </Card>
      <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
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
        <NewPlanForm today={today} />
      </div>
    </>
  );
}
