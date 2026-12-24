import { requireWs } from "@/lib/page";
import { diagnose, type Status } from "@/domain/doctor";
import { money } from "@/domain/metrics";
import { OpButton } from "@/components/op-button";
import { Badge, PageHeader } from "@/components/ui";

export const metadata = { title: "Revenue Doctor" };
const S: Record<Status, { tone: "bad" | "warn" | "ok" | "muted"; label: string }> = { problem: { tone: "bad", label: "Problem" }, watch: { tone: "warn", label: "Watch" }, healthy: { tone: "ok", label: "Healthy" }, no_data: { tone: "muted", label: "Not enough data" } };

export default async function Doctor() {
  const { ws } = await requireWs();
  const d = await diagnose(ws.id);
  const bad = d.checks.filter((c) => c.status === "problem"), known = d.checks.filter((c) => c.status !== "no_data"), unknown = d.checks.filter((c) => c.status === "no_data");
  return (
    <>
      <PageHeader title={bad.length ? `${bad.length} thing${bad.length > 1 ? "s" : ""} holding revenue back` : known.length ? "No revenue problems found" : "Not enough data to diagnose yet"} subtitle="Last 30 days compared with the 30 before." />
      {known.length > 0 && <ul className="divide-y divide-line border-y border-line">{known.map((c) => (
        <li key={c.id} className="grid gap-3 py-5 sm:grid-cols-[1fr_auto] sm:items-center">
          <div className="min-w-0"><p className="flex flex-wrap items-center gap-2"><Badge tone={S[c.status].tone}>{S[c.status].label}</Badge><b className="text-[17px] font-semibold">{c.title}</b><span className="text-xl font-semibold">{c.value}</span></p>
            <p className="mt-1">{c.finding}</p>{c.lossEstimate ? <p className="mt-1 text-sm text-warn">About {money(c.lossEstimate, d.currency)} less than at the previous level (estimate)</p> : null}
            <details className="mt-1 text-sm text-muted"><summary className="cursor-pointer">How this is judged</summary>{c.rule} Based on {c.sample}. Before: {c.previous}. These thresholds are Torch&apos;s starting points, not industry benchmarks.</details></div>
          {c.fix && <OpButton path="/api/doctor" body={{ check: c.id }} then="/approvals" variant={c.status === "problem" ? "primary" : "secondary"}>Prepare a fix</OpButton>}
        </li>))}</ul>}
      {unknown.length > 0 && <section className="mt-8"><h2 className="text-lg font-semibold">Waiting for data</h2><ul className="mt-2 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">{unknown.map((c) => <li key={c.id}><b className="font-medium">{c.title}</b><span className="block text-muted">{c.finding}</span></li>)}</ul></section>}
      {d.tickets.count > 0 && <p className="mt-8 text-sm text-muted">{d.tickets.count} support tickets in 30 days. Latest: {d.tickets.recent.join(" · ")}</p>}
    </>
  );
}
