import Link from "next/link";
import { MonitorPlay } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { oauthProvider } from "@/providers/oauth";
import { quotaUsed } from "@/lib/quota";
import { Badge, Card, CardTitle, CapabilityBadge, Empty, PageHeader, StatusBadge } from "@/components/ui";
import { YouTubeComposer } from "./composer";

export const metadata = { title: "YouTube Studio" };

export default async function YouTubeStudio() {
  const { ws } = await requireWs();
  const prov = oauthProvider("youtube");
  const conn = await q1<{ id: string; display_name: string | null; external_handle: string | null; status: string; avatar_url: string | null }>(
    `SELECT id, display_name, external_handle, status, avatar_url FROM social_connections WHERE workspace_id=$1 AND provider='youtube' AND status <> 'DISCONNECTED' ORDER BY confirmed_at DESC NULLS LAST LIMIT 1`, [ws.id]);
  const used = conn ? await quotaUsed("youtube", conn.id) : 0;
  const videos = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null }>(
    `SELECT id, kind, original_name, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND kind IN ('video','rendered_video') AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`, [ws.id]);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  const recent = await q<{ id: string; status: string; caption: string; title: string | null; permalink: string | null; views: number | null; reactions: number | null; avg_view_pct: string | null }>(
    `SELECT p.id, p.status, r.caption, r.platform_options->>'title' title, pb.permalink, m.views, m.reactions, m.avg_view_pct FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id
       JOIN social_connections c ON c.id=p.connection_id LEFT JOIN publications pb ON pb.post_id=p.id
       LEFT JOIN LATERAL (SELECT views, reactions, avg_view_pct FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true
      WHERE p.workspace_id=$1 AND c.provider='youtube' ORDER BY p.created_at DESC LIMIT 20`, [ws.id]);
  const state = !prov.configured() ? "not_configured" : !conn ? "needs_connection" : conn.status === "ACTIVE" ? "connected" : "permission_restricted";
  return (
    <>
      <PageHeader title="YouTube Studio" subtitle="Shorts and long-form videos through the official YouTube Data API. Every upload needs your approval and runs on the server worker." />
      <Card className="mb-4">
        <CardTitle icon={<MonitorPlay size={20} />} title={conn ? `${conn.display_name ?? "YouTube channel"} ${conn.external_handle ?? ""}` : "YouTube channel"} action={<CapabilityBadge status={state} />} />
        {state === "not_configured" && <p className="text-sm text-muted">Server is missing {prov.missingConfig().join(", ")}. See docs/youtube-setup.md.</p>}
        {state === "needs_connection" && <p className="text-sm text-muted"><Link className="text-ember underline" href="/connections">Connect your YouTube channel</Link> and confirm it.</p>}
        {conn && conn.status !== "ACTIVE" && <p className="text-sm text-warn">Status: {conn.status.toLowerCase().replace("_", " ")}. Fix it in Connected Accounts.</p>}
        {conn && <p className="mt-1 text-sm text-muted">API quota used today: <b className="text-fg">{used.toLocaleString("en-GB")}</b> of {env().YOUTUBE_DAILY_QUOTA.toLocaleString("en-GB")} units (one upload is counted as 1,600 + thumbnail 50). Resets at midnight Pacific Time.</p>}
        <p className="mt-2 text-xs text-muted">Google restricts videos from API projects that have not passed its compliance audit to private viewing. Torch Growth reads every upload back and warns you if that happens.</p>
      </Card>
      <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
        <Card><CardTitle title="New YouTube video" />
          {conn?.status === "ACTIVE" ? <YouTubeComposer connectionId={conn.id} videos={videos} products={products} /> : <p className="text-sm text-muted">Available once a YouTube channel is connected and confirmed.</p>}
        </Card>
        <Card className="h-fit"><CardTitle title="Recent YouTube posts" />
          {recent.length ? <ul className="space-y-2 text-sm">{recent.map((r) => (
            <li key={r.id} className="rounded-[10px] border border-line p-2.5"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} />{r.permalink && <a className="text-ember underline" href={r.permalink} target="_blank" rel="noopener noreferrer">Open on YouTube</a>}</div>
              <Link href={`/posts/${r.id}`} className="mt-1 block font-semibold hover:text-ember">{r.title ?? r.caption.slice(0, 60)}</Link>
              {r.views !== null && <p className="text-xs text-muted">{r.views.toLocaleString("en-GB")} views · {r.reactions ?? 0} likes{r.avg_view_pct ? ` · ${Number(r.avg_view_pct).toFixed(0)}% watched` : ""}</p>}</li>
          ))}</ul> : <Empty title="No YouTube posts yet" />}
          <p className="mt-3 text-xs text-muted"><Badge>Tip</Badge> Shorts must be vertical or square and up to 3 minutes. Make one with a vertical template video.</p>
        </Card>
      </div>
    </>
  );
}
