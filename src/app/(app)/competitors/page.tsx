import { Binoculars, Info } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { listFindings } from "@/domain/bots/runtime";
import { Card, CardTitle, CapabilityBadge, Empty, PageHeader, fmtDate } from "@/components/ui";
import { FindingsList } from "@/components/findings";
import { AddCompetitor, RemoveCompetitor } from "./forms";

export const metadata = { title: "Competitor Intelligence" };

export default async function CompetitorsPage() {
  const { ws } = await requireWs();
  const yt = await q1(`SELECT 1 FROM social_connections WHERE workspace_id=$1 AND provider='youtube' AND status='ACTIVE' AND confirmed_at IS NOT NULL`, [ws.id]);
  const comps = await q<{ id: string; label: string; external_id: string; subscribers: string | null; videos: string | null; views: string | null; captured_at: Date | null; prev_subs: string | null; recent: { videoId?: string; title?: string; publishedAt?: string }[] | null }>(
    `SELECT c.id, c.label, c.external_id, s.subscribers, s.videos, s.views, s.captured_at, p.subscribers prev_subs, s.recent FROM competitors c
       LEFT JOIN LATERAL (SELECT * FROM competitor_snapshots WHERE competitor_id=c.id ORDER BY captured_at DESC LIMIT 1) s ON true
       LEFT JOIN LATERAL (SELECT subscribers FROM competitor_snapshots WHERE competitor_id=c.id ORDER BY captured_at DESC OFFSET 1 LIMIT 1) p ON true
      WHERE c.workspace_id=$1 ORDER BY c.created_at`, [ws.id]);
  const findings = await listFindings(ws.id, { bot: "competitor" });
  const n = (x: string | null) => (x === null ? "hidden" : Number(x).toLocaleString("en-GB"));
  return (
    <>
      <PageHeader title="Competitor Intelligence" subtitle="Public statistics and new uploads of competitor YouTube channels, via the official YouTube Data API." />
      <Card className="mb-4">
        <CardTitle icon={<Info size={20} />} title="Platform coverage" />
        <ul className="space-y-1.5 text-sm">
          <li className="flex flex-wrap items-center gap-2"><b>YouTube</b><CapabilityBadge status={yt ? "connected" : "needs_connection"} /> <span className="text-muted">Public channel statistics and uploads (1 quota unit per lookup).</span></li>
          <li className="flex flex-wrap items-center gap-2"><b>LinkedIn</b><CapabilityBadge status="unavailable" /> <span className="text-muted">LinkedIn&apos;s API exposes no competitor data for personal profiles, and scraping is not allowed.</span></li>
          <li className="flex flex-wrap items-center gap-2"><b>Instagram</b><CapabilityBadge status="permission_restricted" /> <span className="text-muted">Business Discovery needs Facebook-Login-based Instagram access with Meta app review; not available with Instagram Login.</span></li>
        </ul>
      </Card>
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          {comps.length ? comps.map((c) => {
            const delta = c.subscribers && c.prev_subs ? Number(c.subscribers) - Number(c.prev_subs) : null;
            return (
              <Card key={c.id}>
                <CardTitle icon={<Binoculars size={20} />} title={c.label} subtitle={`Channel ${c.external_id}${c.captured_at ? ` · checked ${fmtDate(c.captured_at, ws.timezone)}` : " · not checked yet"}`} action={<RemoveCompetitor id={c.id} />} />
                {c.captured_at ? (
                  <>
                    <dl className="grid grid-cols-3 gap-2 text-sm">
                      <div><dt className="text-muted">Subscribers</dt><dd className="font-semibold">{n(c.subscribers)}{delta !== null ? <span className={delta >= 0 ? "text-ok" : "text-bad"}> ({delta >= 0 ? "+" : ""}{delta.toLocaleString("en-GB")})</span> : null}</dd></div>
                      <div><dt className="text-muted">Videos</dt><dd className="font-semibold">{n(c.videos)}</dd></div>
                      <div><dt className="text-muted">Total views</dt><dd className="font-semibold">{n(c.views)}</dd></div>
                    </dl>
                    {c.recent?.length ? <ul className="mt-3 space-y-1 text-sm">{c.recent.map((v) => <li key={v.videoId}><a className="hover:text-ember" href={`https://www.youtube.com/watch?v=${v.videoId}`} target="_blank" rel="noopener noreferrer">{v.title}</a> <span className="text-xs text-muted">{v.publishedAt ? fmtDate(v.publishedAt, ws.timezone, false) : ""}</span></li>)}</ul> : null}
                  </>
                ) : <p className="text-sm text-muted">The Competitor bot will check this channel on its next run (turn it on in Tracking Bots).</p>}
              </Card>
            );
          }) : <Empty title="No competitors yet">Add a YouTube channel by @handle or channel ID.</Empty>}
          <Card><CardTitle title="Competitor updates" /><FindingsList items={findings} empty="No updates yet." /></Card>
        </div>
        <Card className="h-fit"><CardTitle title="Add a YouTube channel" subtitle="Public channels only." />{yt ? <AddCompetitor /> : <p className="text-sm text-muted">Connect and confirm your YouTube account first.</p>}</Card>
      </div>
    </>
  );
}
