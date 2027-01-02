import { Globe, ListChecks, Search } from "lucide-react";
import { q } from "@/lib/db";
import { keywordReport, listSeoTasks, listSites } from "@/domain/seo";
import { Badge, Card, CardTitle, Empty, fmtDate } from "@/components/ui";
import { AddSite, AuditButton, ImportCsv, TaskStatus } from "./forms";

type Ws = { id: string; timezone: string };
/** What people typed at Google before they saw this business, from the owner's own export. */
export async function Queries({ ws }: { ws: Ws }) {
  const kw = await keywordReport(ws.id, 50);
  return <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] [&>*]:min-w-0">
          <Card><CardTitle title="Keywords" subtitle={kw.source} />{kw.keywords.length ? <>
            {kw.strikingDistance.length > 0 && <p className="mb-2 text-sm"><b>Striking distance</b> (position 8–20): {kw.strikingDistance.map((k) => `${k.keyword} (#${k.position})`).join(", ")}</p>}
            {kw.lowCtrTop.length > 0 && <p className="mb-2 text-sm"><b>Low click-through in the top 5</b>: {kw.lowCtrTop.map((k) => k.keyword).join(", ")}</p>}
            <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm"><thead className="text-xs text-muted"><tr><th className="py-1">Query</th><th>Clicks</th><th>Impressions</th><th>CTR</th><th>Position</th><th>Change</th></tr></thead>
              <tbody className="divide-y divide-line">{kw.keywords.slice(0, 30).map((k) => <tr key={k.keyword}><td className="py-1">{k.keyword}</td><td>{k.clicks}</td><td>{k.impressions}</td><td>{k.ctr === null ? "—" : `${(k.ctr * 100).toFixed(1)}%`}</td><td>{k.position ?? "—"}</td><td className={k.change && k.change > 0 ? "text-ok" : k.change && k.change < 0 ? "text-bad" : ""}>{k.change === null ? "—" : `${k.change > 0 ? "+" : ""}${k.change}`}</td></tr>)}</tbody></table></div></> : <Empty title="No keyword data yet" />}</Card>
<div><Card><CardTitle icon={<Search size={20} />} title="Import Search Console data" subtitle="Search Console → Performance → Export → CSV, then upload Queries.csv here." /><ImportCsv /></Card></div>
  </div>;
}
/** Checks of the owner's websites, and what to repair. */
export async function Website({ ws }: { ws: Ws }) {
  const [sites, tasks] = await Promise.all([listSites(ws.id), listSeoTasks(ws.id)]);
  const audits = await q<{ id: string; url: string; score: number; checks: { id: string; ok: boolean; severity: string; finding: string; fix: string }[]; created_at: Date }>(`SELECT id, url, score, checks, created_at FROM seo_audits WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 3`, [ws.id]);
  return <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]"><div className="min-w-0"><Card><CardTitle icon={<Globe size={20} />} title="Your websites" />{sites.length ? <ul className="mb-3 space-y-2 text-sm">{sites.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-2"><b className="min-w-0 flex-1 truncate">{s.base_url}</b>{s.last_score !== null && <Badge tone={s.last_score >= 80 ? "ok" : s.last_score >= 50 ? "warn" : "bad"}>{s.last_score}/100</Badge>}<AuditButton siteId={s.id} /></li>)}</ul> : <p className="mb-3 text-sm text-muted">No websites yet.</p>}<AddSite /></Card></div><div className="min-w-0 space-y-4">
          {audits[0] ? <Card><CardTitle title={`Latest audit: ${audits[0].score}/100`} subtitle={`${audits[0].url} · ${fmtDate(audits[0].created_at, ws.timezone)}`} />
            <ul className="space-y-2 text-sm">{audits[0].checks.filter((c) => !c.ok).map((c) => <li key={c.id}><Badge tone={c.severity === "high" ? "bad" : c.severity === "medium" ? "warn" : "muted"}>{c.severity}</Badge> {c.finding}<span className="block text-xs text-muted">{c.fix}</span></li>)}</ul>
            <p className="mt-2 text-xs text-muted">Passed: {audits[0].checks.filter((c) => c.ok).map((c) => c.id).join(", ")}</p></Card> : <Card><Empty title="No audits yet">Register your website and run an audit, or ask SEO in the Arena.</Empty></Card>}
          <Card><CardTitle icon={<ListChecks size={20} />} title="Open SEO tasks" />{tasks.length ? <ul className="space-y-2 text-sm">{tasks.map((t) => <li key={t.id} className="rounded-[12px] border border-line p-2.5"><p className="flex flex-wrap items-center gap-2"><Badge tone={t.priority === "high" ? "bad" : t.priority === "normal" ? "warn" : "muted"}>{t.priority}</Badge><b>{t.issue}</b><span className="text-xs text-muted">{t.created_by.startsWith("agent:") ? "SEO" : "you"}</span></p><p className="mt-1 text-muted">{t.recommendation}</p>{t.url && <p className="text-xs">{t.url}</p>}<TaskStatus id={t.id} /></li>)}</ul> : <Empty title="No open tasks" />}</Card>
  </div></div>;
}
