import Link from "next/link";
import { Clapperboard } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { oauthProvider } from "@/providers/oauth";
import { Badge, Card, CardTitle, CapabilityBadge, Empty, PageHeader, StatusBadge } from "@/components/ui";
import { TikTokComposer } from "./composer";

export const metadata = { title: "TikTok Studio" };

export default async function TikTokStudio() {
  const { ws } = await requireWs();
  const prov = oauthProvider("tiktok");
  const conns = await q<{ id: string; display_name: string | null; status: string; scopes: string[] }>(
    `SELECT id, display_name, status, scopes FROM social_connections WHERE workspace_id=$1 AND provider='tiktok' AND status <> 'DISCONNECTED' ORDER BY confirmed_at DESC NULLS LAST`, [ws.id]);
  const active = conns.filter((c) => c.status === "ACTIVE");
  const videos = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null }>(
    `SELECT id, kind, original_name, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND kind IN ('video','rendered_video') AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`, [ws.id]);
  const recent = await q<{ id: string; status: string; caption: string; permalink: string | null; mode: string | null; views: number | null; reactions: number | null }>(
    `SELECT p.id, p.status, r.caption, pb.permalink, r.platform_options->>'mode' mode, m.views, m.reactions FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id
       JOIN social_connections c ON c.id=p.connection_id LEFT JOIN publications pb ON pb.post_id=p.id
       LEFT JOIN LATERAL (SELECT views, reactions FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true
      WHERE p.workspace_id=$1 AND c.provider='tiktok' ORDER BY p.created_at DESC LIMIT 20`, [ws.id]);
  const state = !prov.configured() ? "not_configured" : !conns.length ? "needs_connection" : active.length ? "connected" : "permission_restricted";
  const MODE: Record<string, string> = { direct: "Direct post", inbox: "Inbox draft", manual: "Manual export" };
  return (
    <>
      <PageHeader title="TikTok Studio" subtitle="Videos for TikTok through the official Content Posting API, or a manual export you post yourself. Every post needs your approval." />
      <Card className="mb-4">
        <CardTitle icon={<Clapperboard size={20} />} title={active.length ? active.map((c) => c.display_name ?? "TikTok account").join(", ") : "TikTok account"} action={<CapabilityBadge status={state} />} />
        {state === "not_configured" && <p className="text-sm text-muted">Server is missing {prov.missingConfig().join(", ")}. See docs/facebook-tiktok-setup.md. Manual export still works without a connection once an account is connected.</p>}
        {state === "needs_connection" && <p className="text-sm text-muted"><Link className="text-ember underline" href="/connections">Connect a TikTok account</Link> and confirm it.</p>}
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
          <li>Until TikTok audits this app, direct posts are <b className="text-fg">private (only you)</b> and at most 5 accounts can post per day. TikTok also limits each creator to about 15 API posts per day.</li>
          <li>TikTok does not approve tools used only to upload to accounts you or your team manage. If direct posting isn&apos;t approved for you, use <b className="text-fg">Inbox draft</b> (you finish it in TikTok) or <b className="text-fg">Manual export</b>.</li>
          <li>Torch Growth never adds its own logo or watermark to your videos.</li>
        </ul>
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_400px]">
        <Card><CardTitle title="New TikTok video" />
          {active.length ? <TikTokComposer accounts={active.map((c) => ({ id: c.id, name: c.display_name ?? "TikTok account", canPublish: c.scopes.includes("video.publish"), canUpload: c.scopes.includes("video.upload") }))} videos={videos} /> : <p className="text-sm text-muted">Available once a TikTok account is connected and confirmed.</p>}
        </Card>
        <Card className="h-fit"><CardTitle title="Recent TikTok posts" />
          {recent.length ? <ul className="space-y-2 text-sm">{recent.map((r) => (
            <li key={r.id} className="rounded-[10px] border border-line p-2.5"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} />{r.mode && <Badge>{MODE[r.mode] ?? r.mode}</Badge>}{r.permalink && <a className="text-ember underline" href={r.permalink} target="_blank" rel="noopener noreferrer">Open on TikTok</a>}</div>
              <Link href={`/posts/${r.id}`} className="mt-1 block font-semibold hover:text-ember">{r.caption.slice(0, 70) || "Untitled"}</Link>
              {r.views !== null && <p className="text-xs text-muted">{r.views.toLocaleString("en-GB")} views · {r.reactions ?? 0} likes</p>}</li>
          ))}</ul> : <Empty title="No TikTok posts yet" />}
        </Card>
      </div>
    </>
  );
}
