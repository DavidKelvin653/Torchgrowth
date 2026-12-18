import Link from "next/link";
import { Camera } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { instagramConnectMode, scopeGranted } from "@/providers/oauth";
import { Badge, Card, CardTitle, CapabilityBadge, Empty, PageHeader, StatusBadge } from "@/components/ui";
import { InstagramComposer } from "./composer";

export const metadata = { title: "Instagram Studio" };

export default async function InstagramStudio() {
  const { ws } = await requireWs();
  const mode = instagramConnectMode();
  const conn = await q1<{ id: string; display_name: string | null; status: string; scopes: string[] }>(
    `SELECT id, display_name, status, scopes FROM social_connections WHERE workspace_id=$1 AND provider='instagram' AND status <> 'DISCONNECTED' ORDER BY confirmed_at DESC NULLS LAST LIMIT 1`, [ws.id]);
  const assets = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null }>(
    `SELECT id, kind, original_name, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND kind IN ('image','rendered_image','video','rendered_video') AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 60`, [ws.id]);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  const recent = await q<{ id: string; status: string; caption: string; media_type: string | null; permalink: string | null; reach: number | null; reactions: number | null; saves: number | null; views: number | null }>(
    `SELECT p.id, p.status, r.caption, r.platform_options->>'mediaType' media_type, pb.permalink, m.members_reached reach, m.reactions, m.saves, m.views FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id
       JOIN social_connections c ON c.id=p.connection_id LEFT JOIN publications pb ON pb.post_id=p.id
       LEFT JOIN LATERAL (SELECT members_reached, reactions, saves, views FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true
      WHERE p.workspace_id=$1 AND c.provider='instagram' ORDER BY p.created_at DESC LIMIT 20`, [ws.id]);
  const publicBase = /^https:\/\//.test(env().APP_BASE_URL) && !/\/\/(localhost|127\.)/.test(env().APP_BASE_URL);
  const state = !mode.via ? "not_configured" : !conn ? "needs_connection" : conn.status !== "ACTIVE" ? "permission_restricted" : "connected";
  const noInsights = conn && !scopeGranted(conn.scopes, "instagram_business_manage_insights");
  const TYPE: Record<string, string> = { IMAGE: "Image", REELS: "Reel", CAROUSEL: "Carousel" };
  return (
    <>
      <PageHeader title="Instagram Studio" subtitle="Images, Reels and carousels for an Instagram professional account through Meta's official Instagram API. Every post needs your approval." />
      <Card className="mb-4">
        <CardTitle icon={<Camera size={20} />} title={conn?.display_name ?? "Instagram account"} action={<CapabilityBadge status={state} />} />
        {state === "not_configured" && <p className="text-sm text-muted">Server is missing {mode.missing.join(", ")}. Instagram accounts connect through Meta Unified Login; see docs/meta-unified-login.md.</p>}
        {state === "needs_connection" && <p className="text-sm text-muted"><Link className="text-ember underline" href="/connections">Connect your Instagram professional account</Link> and confirm it.</p>}
        {conn && conn.status !== "ACTIVE" && <p className="text-sm text-warn">Status: {conn.status.toLowerCase().replace("_", " ")}. Fix it in Connected Accounts.</p>}
        {noInsights && <p className="mt-1 text-sm text-warn">Insights permission was not granted, so analytics for this account are unavailable.</p>}
        {!publicBase && <p className="mt-1 text-sm text-warn">Publishing is blocked here: Instagram downloads media from the app&apos;s public HTTPS address, and this server&apos;s address ({env().APP_BASE_URL}) is not public HTTPS.</p>}
        <p className="mt-2 text-xs text-muted">Limits from Meta: 50 API-published posts per 24 hours, JPEG images between 4:5 and 1.91:1 (Torch converts PNG to JPEG), Reels 3 s – 15 min, carousels up to 20 items. Metrics can lag up to 48 hours.</p>
      </Card>
      <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
        <Card><CardTitle title="New Instagram post" />
          {conn?.status === "ACTIVE" ? <InstagramComposer connectionId={conn.id} assets={assets} products={products} /> : <p className="text-sm text-muted">Available once an Instagram professional account is connected and confirmed.</p>}
        </Card>
        <Card className="h-fit"><CardTitle title="Recent Instagram posts" />
          {recent.length ? <ul className="space-y-2 text-sm">{recent.map((r) => (
            <li key={r.id} className="rounded-[10px] border border-line p-2.5"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} />{r.media_type && <Badge>{TYPE[r.media_type] ?? r.media_type}</Badge>}{r.permalink && <a className="text-ember underline" href={r.permalink} target="_blank" rel="noopener noreferrer">Open on Instagram</a>}</div>
              <Link href={`/posts/${r.id}`} className="mt-1 block font-semibold hover:text-ember">{r.caption.slice(0, 70) || "Untitled"}</Link>
              {(r.reach !== null || r.reactions !== null) && <p className="text-xs text-muted">{r.reach !== null ? `${r.reach.toLocaleString("en-GB")} reached · ` : ""}{r.reactions ?? 0} likes{r.saves !== null ? ` · ${r.saves} saves` : ""}{r.views !== null ? ` · ${r.views.toLocaleString("en-GB")} views` : ""}</p>}</li>
          ))}</ul> : <Empty title="No Instagram posts yet" />}
        </Card>
      </div>
    </>
  );
}
