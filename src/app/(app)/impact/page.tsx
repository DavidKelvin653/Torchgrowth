import Link from "next/link";
import { requireWs } from "@/lib/page";
import { impactReport, MINUTES } from "@/domain/impact";
import { fmtMetric, METRIC_LABEL, money, readMetric, type MetricKey } from "@/domain/metrics";
import { LineChart } from "@/components/line-chart";
import { Empty } from "@/components/ui";

export const metadata = { title: "Impact" };
const WORK: Record<string, string> = { post: "Post drafts", mission_task: "Mission tasks", report: "Daily reports" };

export default async function Impact({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { ws } = await requireWs();
  const days = [7, 30, 90].includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 30;
  const r = await impactReport(ws.id, ws.timezone, days);
  const m = (v: number | null) => (v === null ? "—" : money(v, r.currency));
  const unattributed = Math.max(0, r.cur.revenue - r.cur.attributedRevenue);
  const share = r.cur.revenue ? r.cur.attributedRevenue / r.cur.revenue : 0;
  const rows: [string, string, string][] = [
    ["Sales", String(r.cur.sales), String(r.prev.sales)], ["New leads", String(r.cur.leads), String(r.prev.leads)],
    ...(["conversion_rate", "average_order", "repeat_rate"] as MetricKey[]).map((k): [string, string, string] => [METRIC_LABEL[k], fmtMetric(k, readMetric(r.cur, k).value, r.currency), fmtMetric(k, readMetric(r.prev, k).value, r.currency)]),
    ["Marketing spend", m(r.spend), m(r.prev.costs + r.prev.adSpend)], ["Cost per attributed sale", m(r.costPerSale), "—"], ["Return on ad spend", r.returnOnAds === null ? "—" : `${r.returnOnAds.toFixed(1)}×`, "—"], ["Agent cost (USD)", `$${r.cur.aiCost.toFixed(2)}`, `$${r.prev.aiCost.toFixed(2)}`],
  ];
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-sm text-muted">Revenue, last {days} days</h1><p className="mt-1 text-5xl font-semibold tracking-tight">{m(r.cur.revenue)}</p>
          <p className="mt-2 text-muted">{r.revenueChange === null ? "No earlier period to compare" : `${Math.round(Math.abs(r.revenueChange) * 100)}% ${r.revenueChange >= 0 ? "more" : "less"} than the ${days} days before`}</p></div>
        <nav aria-label="Period" className="flex gap-1 rounded-[12px] bg-elevated p-1">{[7, 30, 90].map((d) => <Link key={d} href={`/impact?days=${d}`} aria-current={d === days ? "page" : undefined} className="flex min-h-9 items-center rounded-[9px] px-3 text-sm text-muted aria-[current]:bg-surface aria-[current]:text-fg">{d} days</Link>)}</nav>
      </div>
      {r.cur.revenue || r.prev.revenue || r.cur.sales ? <>
        <div className="mt-8 hidden md:block"><LineChart wide height={260} title={`Revenue per day, last ${days} days${r.currency ? ` (${r.currency})` : ""}`} labels={r.series.map((d) => `${Number(d.day.slice(8))}/${Number(d.day.slice(5, 7))}`)} series={[{ name: "All revenue", color: "var(--chart-1)", values: r.series.map((d) => d.revenue) }, { name: "Traced to a link or campaign", color: "var(--chart-2)", values: r.series.map((d) => d.attributed) }]} /></div><div className="mt-8 md:hidden"><LineChart title={`Revenue per day, last ${days} days${r.currency ? ` (${r.currency})` : ""}`} labels={r.series.map((d) => `${Number(d.day.slice(8))}/${Number(d.day.slice(5, 7))}`)} series={[{ name: "All revenue", color: "var(--chart-1)", values: r.series.map((d) => d.revenue) }, { name: "Traced to a link or campaign", color: "var(--chart-2)", values: r.series.map((d) => d.attributed) }]} /></div>
        <section className="mt-8 grid gap-6 sm:grid-cols-2"><div><h2 className="text-lg font-semibold">{m(r.cur.attributedRevenue)} traced</h2><p className="mt-1 text-sm text-muted">{Math.round(share * 100)}% of revenue came through one of your tracked links or campaigns.</p></div><div><h2 className="text-lg font-semibold">{m(unattributed)} without a known source</h2><p className="mt-1 text-sm text-muted">Torch does not take credit for this. Use tracked links to see more.</p></div></section>
      </> : <div className="mt-8"><Empty title="No sales recorded yet">Connect your store webhook or add a sale in <Link className="text-ember" href="/conversions">Conversions</Link>.</Empty></div>}
      <div className="mt-10 grid gap-10 lg:grid-cols-2">
        <section><h2 className="text-lg font-semibold">Business numbers</h2><table className="mt-2 w-full text-sm"><thead className="text-left text-muted"><tr><th className="py-2 font-normal">Measure</th><th className="text-right font-normal">Now</th><th className="text-right font-normal">Before</th></tr></thead><tbody>{rows.map(([k, a, b]) => <tr key={k} className="border-t border-line"><td className="py-2.5">{k}</td><td className="text-right font-medium">{a}</td><td className="text-right text-muted">{b}</td></tr>)}</tbody></table></section>
        <div className="space-y-10">
          <section><h2 className="text-lg font-semibold">About {r.minutesSaved >= 60 ? `${Math.round(r.minutesSaved / 60)} hours` : `${r.minutesSaved} minutes`} of work done</h2><p className="mt-1 text-sm text-muted">An estimate: finished agent work multiplied by typical times.</p><ul className="mt-2 divide-y divide-line text-sm">{r.work.map((w) => <li key={w.kind} className="flex justify-between py-2.5"><span>{WORK[w.kind]}</span><span>{w.n} × {MINUTES[w.kind]} min</span></li>)}</ul></section>
          <section><h2 className="text-lg font-semibold">After your decisions</h2>{r.measured.length ? <ul className="mt-2 divide-y divide-line text-sm">{r.measured.map((p, i) => { const k = p.metric as MetricKey; return <li key={i} className="py-2.5"><b className="font-medium">{p.title}</b><span className="block text-muted">{METRIC_LABEL[k]}: {fmtMetric(k, Number(p.baseline), r.currency)} before, {fmtMetric(k, p.measured === null ? null : Number(p.measured), r.currency)} after 14 days</span></li>; })}</ul> : <p className="mt-1 text-sm text-muted">Results appear 14 days after you approve a proposal that targets a number.</p>}</section>
        </div>
      </div>
      {r.otherCurrencies.length > 0 && <p className="mt-8 text-sm text-muted">Not included above: {r.otherCurrencies.map((o) => money(o.total, o.currency)).join(", ")} in other currencies.</p>}
    </>
  );
}
