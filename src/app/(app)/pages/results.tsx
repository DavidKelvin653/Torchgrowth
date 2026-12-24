import { SOURCE_LABEL, type traffic } from "@/domain/site-stats";
import { money } from "@/domain/metrics";

type T = Awaited<ReturnType<typeof traffic>>;
const DEVICE: Record<string, string> = { mobile: "Phone", desktop: "Computer", tablet: "Tablet", other: "Unknown" };
export function SiteResults({ t }: { t: T }) {
  const top = Math.max(1, ...t.daily.map((d) => d.views)), day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const list = (rows: { label: string; n: number }[]) => <dl className="space-y-1.5">{rows.map((r) => <div key={r.label} className="flex items-baseline gap-3 text-sm"><dt className="min-w-0 flex-1 truncate">{r.label}</dt><dd className="tabular-nums">{r.n.toLocaleString("en-GB")}</dd></div>)}</dl>;
  return (
    <section className="mt-12"><h2 className="text-xl font-semibold">Results <span className="font-normal text-muted">last {t.days} days</span></h2>
      {t.visits === 0 ? <p className="mt-2 text-muted">No visits yet. Page views are counted per day, without cookies or personal details.</p> : <>
        <p className="mt-2 text-lg"><b className="font-semibold tabular-nums">{t.visits.toLocaleString("en-GB")}</b> page view{t.visits === 1 ? "" : "s"}, <b className="font-semibold tabular-nums">{t.answers}</b> answer{t.answers === 1 ? "" : "s"}{t.rate !== null && t.visits >= 100 ? ` (${(t.rate * 100).toFixed(1)}%)` : ""}</p>
        <div className="mt-4 flex h-28 items-end gap-0.5 border-b border-line" role="img" aria-label={`Page views per day. Highest day: ${top}.`}>{t.daily.map((d) => <span key={d.day} title={`${day(d.day)}: ${d.views}`} className="min-w-0 flex-1 rounded-t-[3px] bg-ember" style={{ height: d.views ? `${Math.max(3, (d.views / top) * 100)}%` : 0 }} />)}</div>
        <div className="mt-1 flex justify-between text-xs text-muted"><span>{day(t.daily[0]!.day)}</span><span>{day(t.daily.at(-1)!.day)}</span></div>
        <div className="mt-6 grid gap-8 sm:grid-cols-3"><div><h3 className="mb-2 font-medium">Where people came from</h3>{list(t.sources.map((s) => ({ label: SOURCE_LABEL[s.source], n: s.views })))}</div><div><h3 className="mb-2 font-medium">Device</h3>{list(t.devices.map((d) => ({ label: DEVICE[d.device] ?? d.device, n: d.views })))}</div><div><h3 className="mb-2 font-medium">Pages</h3>{list(t.pages.slice(0, 6).map((p) => ({ label: p.title, n: p.views })))}</div></div></>}
      {t.buyers.length > 0 && <p className="mt-6 text-sm">{t.buyers.map((b) => `${b.people} ${b.people === 1 ? "person" : "people"} who answered a form here later bought for ${money(b.total, b.currency)} (${b.orders} paid order${b.orders === 1 ? "" : "s"}).`).join(" ")} <span className="text-muted">This shows the order of events, not that the website caused the sale.</span></p>}
    </section>
  );
}
