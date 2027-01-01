import Link from "next/link";
import { MIN_COHORT, MIN_GAPS, type customerValue, type Risk } from "@/domain/value";
import { money } from "@/domain/metrics";
import { Badge, Empty, fmtDate } from "@/components/ui";

const R: Record<Risk, { tone: "ok" | "warn" | "bad"; label: string }> = { on_time: { tone: "ok", label: "On time" }, late: { tone: "warn", label: "Late" }, likely_lost: { tone: "bad", label: "Likely lost" } };
export function CustomerValue({ v, tz }: { v: Awaited<ReturnType<typeof customerValue>>; tz: string }) {
  if (!v.top.length) return <Empty title="No paid orders linked to customers yet">Value appears when your store sends orders with an email address.</Empty>;
  const n = (r: Risk) => v.customers.filter((c) => c.risk === r).length;
  return (
    <>
      <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        <div><dt className="text-sm text-muted">First-year value</dt><dd className="mt-1 tile-figure font-semibold">{v.firstYearValue === null ? "—" : money(v.firstYearValue, v.currency)}</dd><dd className="text-xs text-muted">{v.firstYearValue === null ? `Needs ${MIN_COHORT} customers known for a year (${v.cohort} so far)` : `Average of ${v.cohort} customers`}</dd></div>
        <div><dt className="text-sm text-muted">Time between orders</dt><dd className="mt-1 tile-figure font-semibold">{v.typicalGap === null ? "—" : `${Math.round(v.typicalGap)} days`}</dd><dd className="text-xs text-muted">{v.typicalGap === null ? `Needs ${MIN_GAPS} repeat orders (${v.gaps} so far)` : `Middle of ${v.gaps} repeat orders`}</dd></div>
        <div><dt className="text-sm text-muted">Late</dt><dd className="mt-1 tile-figure font-semibold">{v.typicalGap === null ? "—" : n("late")}</dd><dd className="text-xs text-muted">Past 1.5 times their usual gap</dd></div>
        <div><dt className="text-sm text-muted">Likely lost</dt><dd className="mt-1 tile-figure font-semibold">{v.typicalGap === null ? "—" : n("likely_lost")}</dd><dd className="text-xs text-muted">Past 3 times their usual gap</dd></div>
      </dl>
      <div className="mt-8 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-muted"><tr><th className="py-2 font-normal">Customer</th><th className="text-right font-normal">Spent</th><th className="text-right font-normal">Orders</th><th className="pl-6 font-normal">Last order</th><th className="font-normal">Status</th></tr></thead>
        <tbody>{v.top.slice(0, 50).map((c) => { const k = v.customers.find((x) => x.id === c.id); return <tr key={c.id} className="border-t border-line"><td className="max-w-[220px] truncate py-2.5"><Link href={`/crm?c=${c.id}`} className="font-medium hover:text-ember">{c.name ?? c.email ?? "Customer"}</Link></td><td className="text-right">{money(c.value, v.currency)}</td><td className="text-right">{c.orders}</td><td className="pl-6 text-muted">{fmtDate(c.last, tz, false)}</td><td>{k ? <span title={`${k.days} days since the last order. Usual gap ${k.gap} days (${k.own ? "their own" : "shop average"}).`}><Badge tone={R[k.risk].tone}>{R[k.risk].label}</Badge></span> : <span className="text-muted">Not enough data</span>}</td></tr>; })}</tbody></table></div>
      <p className="mt-4 text-sm text-muted">Late and lost follow a simple rule based on past gaps, not a prediction model. Refunded orders are left out.</p>
    </>
  );
}
