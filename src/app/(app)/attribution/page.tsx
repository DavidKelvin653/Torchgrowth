import Link from "next/link";
import { GitBranch } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { campaignIntelligence, listCosts, MODEL_LABEL, MODELS, type Model } from "@/domain/attribution";
import { Badge, Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { CostForm, DeleteCost } from "./forms";

export const metadata = { title: "Campaign Intelligence" };
const n = (x: number | null | undefined, d = 0) => (x === null || x === undefined ? "—" : x.toLocaleString("en", { maximumFractionDigits: d }));
const money = (m: Record<string, number>) => (Object.keys(m).length ? Object.entries(m).map(([c, v]) => `${c} ${v.toLocaleString("en", { maximumFractionDigits: 2 })}`).join(" + ") : "—");
const STAGES = [["registration", "Registrations"], ["app_download", "App downloads"], ["trial", "Trials"], ["purchase", "Purchases"], ["subscription", "Subscriptions"], ["lead", "Leads"]] as const;

export default async function Attribution({ searchParams }: { searchParams: Promise<{ model?: string; days?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const model = (MODELS as readonly string[]).includes(sp.model ?? "") ? (sp.model as Model) : "last_touch";
  const days = [7, 30, 90, 365].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const [ci, costs, campaigns, launches] = await Promise.all([campaignIntelligence(ws.id, { days, model }), listCosts(ws.id),
    q<{ id: string; name: string }>(`SELECT id, name FROM campaigns WHERE workspace_id=$1 ORDER BY created_at DESC`, [ws.id]),
    q<{ id: string; name: string }>(`SELECT id, name FROM launches WHERE workspace_id=$1 ORDER BY launch_at DESC`, [ws.id])]);
  const href = (o: { model?: string; days?: number }) => `/attribution?model=${o.model ?? model}&days=${o.days ?? days}`;
  return (
    <>
      <PageHeader title="Campaign Intelligence" subtitle="Funnels, attribution and return per campaign and launch, from your platform metrics, Torch links and reported conversions. Verified and estimated figures are kept apart; missing data shows as —, never as zero." />
      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Model:</span>{MODELS.map((m) => <Link key={m} href={href({ model: m })} className={`min-h-9 rounded-full border px-3 py-1.5 ${m === model ? "border-ember text-ember" : "border-line text-muted"}`}>{MODEL_LABEL[m]}</Link>)}
          <span className="ml-2 text-muted">Period:</span>{[7, 30, 90, 365].map((d) => <Link key={d} href={href({ days: d })} className={`min-h-9 rounded-full border px-3 py-1.5 ${d === days ? "border-ember text-ember" : "border-line text-muted"}`}>{d} d</Link>)}
        </div>
        <p className="mt-3 text-sm">{ci.totals.conversions} conversions · verified by click id {ci.totals.basis.click_id}, by link or campaign code {ci.totals.basis.link_code + ci.totals.basis.campaign_reported}, entered by you {ci.totals.basis.owner_entered} · unattributed {ci.totals.unattributed} · multi-touch journeys {ci.totals.multiTouchConversions}</p>
        <ul className="mt-2 space-y-0.5 text-xs text-muted"><li><b>Verified:</b> {ci.definitions.verified}</li><li><b>Estimated:</b> {ci.definitions.estimated}</li><li><b>—:</b> {ci.definitions.unavailable}</li></ul>
      </Card>
      {ci.groups.length ? <div className="grid gap-4 xl:grid-cols-2">{ci.groups.map((g) => (
        <Card key={g.key}>
          <CardTitle icon={<GitBranch size={20} />} title={g.name} subtitle={g.kind === "campaign" ? `${g.funnel.publishedPosts} published posts, ${g.funnel.measuredPosts} with metrics` : g.kind === "launch" ? "Launch milestone links" : "Tracked links not tied to a campaign"} />
          <div className="overflow-x-auto"><table className="w-full min-w-[360px] text-left text-sm"><tbody className="divide-y divide-line">
            <tr><td className="py-1">Exposure (platform)</td><td className="text-right tabular-nums">{n(g.funnel.exposure)}</td><td /></tr>
            <tr><td className="py-1">Engagements (platform)</td><td className="text-right tabular-nums">{n(g.funnel.engagements)}</td><td /></tr>
            <tr><td className="py-1">Link clicks (Torch, humans)</td><td className="text-right tabular-nums">{n(g.funnel.clicks)}</td><td /></tr>
            {STAGES.filter(([k]) => g.funnel.events[k].verified || g.funnel.events[k].credited).map(([k, label]) => (
              <tr key={k}><td className="py-1">{label}</td><td className="text-right tabular-nums">{g.funnel.events[k].verified} verified</td><td className="pl-3 text-right text-muted tabular-nums">{n(g.funnel.events[k].credited, 2)} credited</td></tr>))}
            <tr><td className="py-1">Revenue</td><td className="text-right tabular-nums">{money(g.revenue.verified)}</td><td className="pl-3 text-right text-muted">{money(g.revenue.credited)}</td></tr>
            <tr><td className="py-1">Costs (entered)</td><td className="text-right tabular-nums">{money(g.cost)}</td><td /></tr>
          </tbody></table></div>
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {g.conversions.estimated && <Badge tone="info">credit is estimated ({MODEL_LABEL[model]})</Badge>}
            <Badge>Click → conversion {g.clickToConversion === null ? "—" : `${(g.clickToConversion * 100).toFixed(1)}%`}</Badge>
            <Badge>Cost / conversion {g.costPerConversion ? `${g.costPerConversion.currency} ${n(g.costPerConversion.amount, 2)}` : "—"}</Badge>
            <Badge>Cost / paying customer {g.costPerPayingCustomer ? `${g.costPerPayingCustomer.currency} ${n(g.costPerPayingCustomer.amount, 2)}` : "—"}</Badge>
            <Badge tone={g.roas !== null && g.roas < 1 ? "bad" : g.roas !== null ? "ok" : undefined}>ROAS {g.roas === null ? "—" : `${g.roas.toFixed(2)}×`}</Badge>
          </div>
        </Card>
      ))}</div> : <Card><Empty title="Nothing to analyse yet">Create tracked links for your campaigns, publish, and record conversions (by hand or through the signed webhook).</Empty></Card>}
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle title="Costs" subtitle="Enter what each campaign or launch cost (ad spend from your ads dashboard, production, tools). Torch never spends money." />
          {campaigns.length || launches.length ? <CostForm campaigns={campaigns} launches={launches} /> : <Empty title="No campaigns or launches yet">Costs are recorded against one of them.</Empty>}
          {costs.length > 0 && <ul className="mt-3 divide-y divide-line text-sm">{costs.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5"><span className="min-w-0 flex-1 truncate">{c.incurred_on} · {c.target} · {c.kind.replace("_", " ")}{c.note ? ` · ${c.note}` : ""}</span><b className="tabular-nums">{c.currency} {Number(c.amount).toLocaleString("en")}</b><DeleteCost id={c.id} /></li>)}</ul>}
        </Card>
        <Card>
          <CardTitle title="Sending conversions from your site or app" subtitle="Signed webhook (see docs/mvp2-growth.md)." />
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            <li>Turn on <b>click id</b> for a tracked link: visitors arrive with <code>tg_click</code> (and <code>tg_campaign</code>). Store it and send it back as <code>clickId</code> for click-level verification.</li>
            <li>Set <code>event</code> to registration, app_download, trial, purchase, subscription or lead.</li>
            <li>Send earlier visits as <code>touches</code> (oldest first) to enable multi-touch models.</li>
            <li>App-store downloads can only be counted when your app or measurement partner reports them here; Torch does not read store consoles.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
