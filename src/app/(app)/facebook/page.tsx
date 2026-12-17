import Link from "next/link";
import { Globe } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { oauthProvider } from "@/providers/oauth";
import { Card, CardTitle, CapabilityBadge, Empty, PageHeader, StatusBadge } from "@/components/ui";
import { FacebookComposer } from "./composer";

export const metadata = { title: "Facebook Studio" };

export default async function FacebookStudio() {
  const { ws } = await requireWs();
  const prov = oauthProvider("facebook");
  const conns = await q<{ id: string; display_name: string | null; status: string; scopes: string[] }>(
    `SELECT id, display_name, status, scopes FROM social_connections WHERE workspace_id=$1 AND provider='facebook' AND status <> 'DISCONNECTED' ORDER BY confirmed_at DESC NULLS LAST`, [ws.id]);
  const active = conns.filter((c) => c.status === "ACTIVE");
  const assets = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null }>(
    `SELECT id, kind, original_name, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND kind IN ('image','rendered_image','video','rendered_video') AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 60`, [ws.id]);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  const recent = await q<{ id: string; status: string; caption: string; permalink: string | null; reach: number | null; reactions: number | null; comments: number | null; reshares: number | null; page: string | null }>(
    `SELECT p.id, p.status, r.caption, pb.permalink, m.members_reached reach, m.reactions, m.comments, m.reshares, c.display_name page FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id
       JOIN social_connections c ON c.id=p.connection_id LEFT JOIN publications pb ON pb.post_id=p.id
       LEFT JOIN LATERAL (SELECT members_reached, reactions, comments, reshares FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true
      WHERE p.workspace_id=$1 AND c.provider='facebook' ORDER BY p.created_at DESC LIMIT 20`, [ws.id]);
  const insights = await q1<{ n: number }>(`SELECT count(*)::int n FROM social_connections WHERE workspace_id=$1 AND provider='facebook' AND status='ACTIVE' AND NOT ('read_insights' = ANY(scopes))`, [ws.id]);
  const publicBase = /^https:\/\//.test(env().APP_BASE_URL) && !/\/\/(localhost|127\.)/.test(env().APP_BASE_URL);
  const state = !prov.configured() ? "not_configured" : !conns.length ? "needs_connection" : active.length ? "connected" : "permission_restricted";
  return (
    <>
      <PageHeader title="Facebook Studio" subtitle="Text, image and video posts for Facebook Pages you manage, through Meta's official Pages API. Every post needs your approval." />
      <Card className="mb-4">
        <CardTitle icon={<Globe size={20} />} title={active.length ? active.map((c) => c.display_name ?? "Facebook Page").join(", ") : "Facebook Page"} action={<CapabilityBadge status={state} />} />
        {state === "not_configured" && <p className="text-sm text-muted">Server is missing {prov.missingConfig().join(", ")}. See docs/facebook-tiktok-setup.md.</p>}
        {state === "needs_connection" && <p className="text-sm text-muted"><Link className="text-ember underline" href="/connections">Connect a Facebook Page</Link> and confirm it.</p>}
        {conns.some((c) => c.status !== "ACTIVE") && <p className="text-sm text-warn">Some Pages need attention in Connected Accounts.</p>}
        {(insights?.n ?? 0) > 0 && <p className="mt-1 text-sm text-warn">read_insights was not granted for a Page, so viewer counts are unavailable there.</p>}
        {!publicBase && <p className="mt-1 text-sm text-warn">Image and video posts are blocked here: Facebook downloads media from the app&apos;s public HTTPS address. Text posts are not affected.</p>}
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_400px]">
        <Card><CardTitle title="New Facebook post" />
          {active.length ? <FacebookComposer pages={active.map((c) => ({ id: c.id, name: c.display_name ?? "Facebook Page" }))} assets={assets} products={products} /> : <p className="text-sm text-muted">Available once a Facebook Page is connected and confirmed.</p>}
        </Card>
        <Card className="h-fit"><CardTitle title="Recent Facebook posts" />
          {recent.length ? <ul className="space-y-2 text-sm">{recent.map((r) => (
            <li key={r.id} className="rounded-[10px] border border-line p-2.5"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} /><span className="text-xs text-muted">{r.page}</span>{r.permalink && <a className="text-ember underline" href={r.permalink} target="_blank" rel="noopener noreferrer">Open on Facebook</a>}</div>
              <Link href={`/posts/${r.id}`} className="mt-1 block font-semibold hover:text-ember">{r.caption.slice(0, 70) || "Untitled"}</Link>
              {r.reactions !== null && <p className="text-xs text-muted">{r.reach !== null ? `${r.reach.toLocaleString("en-GB")} viewers · ` : ""}{r.reactions} reactions · {r.comments ?? 0} comments · {r.reshares ?? 0} shares</p>}</li>
          ))}</ul> : <Empty title="No Facebook posts yet" />}
        </Card>
      </div>
    </>
  );
}
