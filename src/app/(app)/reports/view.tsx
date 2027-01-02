import Link from "next/link";
import { Newspaper } from "lucide-react";
import { q } from "@/lib/db";
import type { buildDailyReport } from "@/domain/reports";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { GenerateReport } from "./generate";

type Report = Awaited<ReturnType<typeof buildDailyReport>>;

/** The report of each morning, kept as it was. */
export async function ReportsView({ ws, date: want, base, head = true }: { ws: { id: string; timezone: string }; date?: string; base: string; head?: boolean }) {
  const list = await q<{ report_date: string; data: Report; created_at: Date }>(`SELECT report_date, data, created_at FROM growth_reports WHERE workspace_id=$1 ORDER BY report_date DESC LIMIT 30`, [ws.id]);
  const r = list.find((x) => x.report_date === want) ?? list[0];
  return (
    <>
      {head ? <PageHeader title="Daily Growth Reports" subtitle="Generated every morning on the server from real records only (posts, metrics, findings, sales, ad results)." action={<GenerateReport />} /> : <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 flex-1 basis-60 text-sm text-muted">A report is kept every morning. It is made from real records only.</p><GenerateReport /></div>}
      {!r ? <Empty title="No reports yet">The first report appears tomorrow morning, or generate today&apos;s now.</Empty> : (
        <div className="grid gap-4 xl:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            <Card className="ember-glow">
              <CardTitle icon={<Newspaper size={20} />} title={`Report for ${r.report_date}`} subtitle={`${r.data.timezone} · generated ${fmtDate(r.created_at, ws.timezone)}`} />
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><p className="tile-figure font-extrabold">{r.data.published.reduce((n, p) => n + p.posts - p.mock, 0)}</p><p className="text-muted">Real posts published</p></div>
                <div><p className="tile-figure font-extrabold">{r.data.metrics.exposure.toLocaleString("en-GB")}</p><p className="text-muted">Impressions/views captured</p></div>
                <div><p className="tile-figure font-extrabold">{r.data.conversions.count}</p><p className="text-muted">Sales ({r.data.conversions.humanClicks} link clicks)</p></div>
                <div><p className="tile-figure font-extrabold">{r.data.ads.spend === null ? "—" : r.data.ads.spend.toLocaleString("en-GB")}</p><p className="text-muted">Ad spend recorded</p></div>
              </div>
              {r.data.published.length > 0 && <p className="mt-3 text-sm">{r.data.published.map((p) => `${p.platform}: ${p.posts}${p.mock ? ` (${p.mock} mock)` : ""}`).join(" · ")}</p>}
            </Card>
            <Card>
              <CardTitle title="What needs attention" subtitle={Object.entries(r.data.findings).map(([k, v]) => `${v} ${k}`).join(" · ") || "No open findings"} />
              {r.data.topFindings.length ? <ul className="space-y-1.5 text-sm">{r.data.topFindings.map((f, i) => <li key={i}><Badge tone={f.severity === "danger" ? "bad" : f.severity === "warning" ? "warn" : f.severity === "opportunity" ? "ember" : "info"}>{f.severity}</Badge> {f.title} <span className="text-xs text-muted">({f.bot})</span></li>)}</ul> : <p className="text-sm text-muted">Nothing new.</p>}
            </Card>
            <Card>
              <CardTitle title="Coming up" />
              {r.data.upcoming.length ? <ul className="space-y-1 text-sm">{r.data.upcoming.map((u) => <li key={u.id}><Link className="hover:text-ember" href={`/posts/${u.id}`}>{fmtDate(u.at, ws.timezone)} · {u.platform} · {u.caption}</Link></li>)}</ul> : <p className="text-sm text-muted">Nothing scheduled.</p>}
            </Card>
          </div>
          <Card className="h-fit">
            <CardTitle title="Previous reports" />
            <ul className="space-y-1 text-sm">{list.map((x) => <li key={x.report_date}><Link aria-current={x.report_date === r.report_date ? "page" : undefined} className={x.report_date === r.report_date ? "font-bold text-ember" : "hover:text-ember"} href={`${base}${base.includes("?") ? "&" : "?"}date=${x.report_date}`}>{x.report_date}</Link></li>)}</ul>
          </Card>
        </div>
      )}
    </>
  );
}
