import Link from "next/link";
import { Newspaper } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import type { buildDailyReport } from "@/domain/reports";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { GenerateReport } from "./generate";

export const metadata = { title: "Daily Growth Reports" };
type Report = Awaited<ReturnType<typeof buildDailyReport>>;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { ws } = await requireWs();
  const list = await q<{ report_date: string; data: Report; created_at: Date }>(`SELECT report_date, data, created_at FROM growth_reports WHERE workspace_id=$1 ORDER BY report_date DESC LIMIT 30`, [ws.id]);
  const want = (await searchParams).date;
  const r = list.find((x) => x.report_date === want) ?? list[0];
  return (
    <>
      <PageHeader title="Daily Growth Reports" subtitle="Generated every morning on the server from real records only (posts, metrics, findings, sales, ad results)." action={<GenerateReport />} />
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
            <ul className="space-y-1 text-sm">{list.map((x) => <li key={x.report_date}><Link aria-current={x.report_date === r.report_date ? "page" : undefined} className={x.report_date === r.report_date ? "font-bold text-ember" : "hover:text-ember"} href={`/reports?date=${x.report_date}`}>{x.report_date}</Link></li>)}</ul>
          </Card>
        </div>
      )}
    </>
  );
}
