import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q, q1, tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createPost } from "@/domain/posts";
import { checkCaption, normalizeCaption, normalizeHashtags } from "@/content/validate";
import { loadBrand } from "@/domain/content";
import { ANGLES } from "@/content/types";
import { validatePlatformOptions } from "@/domain/platform-content";

export const PostInput = z.object({
  connectionId: z.string().uuid(),
  productId: z.string().uuid().nullable().optional(),
  caption: z.string().min(1).max(3000),
  hashtags: z.array(z.string().max(40)).max(10).default([]),
  mediaAssetId: z.string().uuid().nullable().optional(),
  includeProductUrl: z.boolean().default(true),
  source: z.enum(["manual", "template", "ai"]).default("manual"),
  angle: z.enum(ANGLES).optional(),
  templateId: z.string().max(40).optional(),
  altText: z.string().max(300).optional(),
  platformOptions: z.record(z.string(), z.unknown()).default({}).refine((o) => JSON.stringify(o).length < 8000, "Platform options too large"),
});

/** Destination URL and facts version always come from the server-side product record. */
export async function resolveRevision(workspaceId: string, b: z.infer<typeof PostInput>) {
  let destinationUrl: string | null = null;
  let factsVersion: number | undefined;
  if (b.productId) {
    const p = await q1<{ purchase_url: string | null; url_confirmed_at: Date | null; facts_version: number }>(`SELECT purchase_url, url_confirmed_at, facts_version FROM products WHERE workspace_id=$1 AND id=$2 AND status='ACTIVE'`, [workspaceId, b.productId]);
    if (!p) throw new AppError("NOT_FOUND", "Product not found", 404);
    factsVersion = p.facts_version;
    if (b.includeProductUrl && p.purchase_url) {
      if (!p.url_confirmed_at) throw new AppError("URL_UNCONFIRMED", "Confirm the product's purchase link in the Library before using it", 422);
      destinationUrl = p.purchase_url;
    }
  }
  const caption = normalizeCaption(b.caption);
  const platformOptions = await validatePlatformOptions(workspaceId, b.connectionId, b.mediaAssetId ?? null, b.platformOptions ?? {});
  const hashtags = normalizeHashtags(b.hashtags);
  const brand = await loadBrand(workspaceId);
  const check = checkCaption(caption, hashtags, destinationUrl, brand.forbiddenClaims);
  if (!check.ok) throw new AppError("CONTENT_INVALID", check.errors.join("; "), 422);
  return {
    caption, hashtags, mediaAssetId: b.mediaAssetId ?? null, destinationUrl, source: b.source, platformOptions,
    generator: { kind: b.source, angle: b.angle, templateId: b.templateId, factsVersion, productId: b.productId ?? null, altText: b.altText },
  };
}

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const status = req.nextUrl.searchParams.get("status");
  return {
    posts: await q(
      `SELECT p.id, p.status, p.status_reason, p.scheduled_at, p.campaign_id, p.created_at, r.caption, r.media_asset_id, c.display_name AS account
         FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections c ON c.id=p.connection_id
        WHERE p.workspace_id=$1 AND ($2::text IS NULL OR p.status=$2) ORDER BY p.created_at DESC LIMIT 100`,
      [ws.id, status],
    ),
  };
});

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, PostInput);
  const revision = await resolveRevision(ws.id, b);
  const { post } = await tx((c) => createPost(c, { workspaceId: ws.id, connectionId: b.connectionId, productId: b.productId ?? null, userId: user.id, actor: `user:${user.id}`, revision }));
  return { id: post.id };
});
