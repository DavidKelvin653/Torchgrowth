import { z } from "zod";
import { q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { checkCaption, normalizeCaption, normalizeHashtags } from "@/content/validate";
import { loadBrand } from "@/domain/content";
import { ANGLES } from "@/content/types";
import { validatePlatformOptions } from "@/domain/platform-content";

/** Post input shared by the API and the agents: identical validation for both. */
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
