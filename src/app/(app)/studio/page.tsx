import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { listConnections, publicConnection } from "@/domain/connections";
import { aiDescription } from "@/content/ai";
import { PageHeader } from "@/components/ui";
import { Studio, type StudioInit } from "./studio";

export const metadata = { title: "Content Studio" };

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ post?: string; product?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const connections = (await listConnections(ws.id)).filter((c) => c.status !== "DISCONNECTED").map(publicConnection);
  const products = await q<{ id: string; name: string; purchase_url: string | null; url_confirmed_at: Date | null; cover_asset_id: string | null }>(
    `SELECT id, name, purchase_url, url_confirmed_at, cover_asset_id FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  const assets = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; template_id: string | null }>(
    `SELECT id, kind, original_name, width, height, template_id FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL AND validation_status='VALID' AND rights_confirmed AND COALESCE(template_id,'') <> 'carousel-slide' ORDER BY created_at DESC LIMIT 80`, [ws.id]);
  let init: StudioInit | null = null;
  if (sp.post && /^[0-9a-f-]{36}$/.test(sp.post)) {
    const r = await q1<{ id: string; status: string; connection_id: string; product_id: string | null; caption: string; hashtags: string[]; media_asset_id: string | null; destination_url: string | null; generator: { angle?: string; templateId?: string } }>(
      `SELECT p.id, p.status, p.connection_id, p.product_id, r.caption, r.hashtags, r.media_asset_id, r.destination_url, r.generator
         FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND p.id=$2`, [ws.id, sp.post]);
    if (r) init = { postId: r.id, status: r.status, connectionId: r.connection_id, productId: r.product_id, caption: r.caption, hashtags: r.hashtags, mediaAssetId: r.media_asset_id, includeProductUrl: Boolean(r.destination_url), angle: r.generator.angle };
  }
  return (
    <>
      <PageHeader title={init ? "Edit post" : "Content Studio"} subtitle={init ? "Saving creates a new revision. Any previous approval is invalidated." : "Compose or generate a post, check the exact preview, then save it as a draft to approve and publish."} />
      <Studio
        connections={connections.map((c) => ({ id: c.id, name: c.displayName ?? "LinkedIn member", status: c.status, isMock: c.isMock, avatarUrl: c.avatarUrl }))}
        products={products.map((p) => ({ id: p.id, name: p.name, url: p.purchase_url, urlConfirmed: Boolean(p.url_confirmed_at), hasCover: Boolean(p.cover_asset_id) }))}
        assets={assets.filter((a) => a.kind !== "audio")}
        audio={assets.filter((a) => a.kind === "audio").map((a) => ({ id: a.id, name: a.original_name ?? "audio" }))}
        ai={aiDescription()}
        init={init ?? (sp.product ? { productId: sp.product } as StudioInit : null)}
      />
    </>
  );
}
