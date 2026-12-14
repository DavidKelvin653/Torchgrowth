import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { renderGraphic, TEMPLATE_VERSION, TextOverflowError } from "@/media/graphics";
import { assetPath } from "@/media/storage";
import { aiContent } from "@/content/ai";
import { templateContent } from "@/content/templates";
import { checkCaption, similarity } from "@/content/validate";
import { ANGLES, type Angle, type BrandKit, type GeneratedContent, type ProductFacts } from "@/content/types";
import { storeRendered } from "./assets";

export async function loadProductFacts(workspaceId: string, productId: string): Promise<ProductFacts & { coverPath: string | null }> {
  const p = await q1<{
    id: string; name: string; kind: string; approved_description: string; approved_facts: string[]; purchase_url: string | null;
    url_confirmed_at: Date | null; price: string | null; currency: string | null; cover_asset_id: string | null; facts_version: number; status: string;
  }>(`SELECT * FROM products WHERE workspace_id=$1 AND id=$2`, [workspaceId, productId]);
  if (!p || p.status !== "ACTIVE") throw notFound("Product");
  let coverPath: string | null = null;
  if (p.cover_asset_id) {
    const a = await q1<{ storage_key: string; validation_status: string; rights_confirmed: boolean }>(`SELECT storage_key, validation_status, rights_confirmed FROM assets WHERE id=$1 AND workspace_id=$2 AND deleted_at IS NULL`, [p.cover_asset_id, workspaceId]);
    if (a && a.validation_status === "VALID" && a.rights_confirmed) coverPath = assetPath(a.storage_key);
  }
  return {
    id: p.id, name: p.name, kind: p.kind, approvedDescription: p.approved_description, approvedFacts: p.approved_facts,
    purchaseUrl: p.purchase_url, urlConfirmed: Boolean(p.url_confirmed_at), price: p.price, currency: p.currency,
    hasCover: Boolean(coverPath), factsVersion: p.facts_version, coverPath,
  };
}

export async function loadBrand(workspaceId: string): Promise<BrandKit> {
  const w = await q1<{ name: string; brand_settings: Partial<BrandKit> }>(`SELECT name, brand_settings FROM workspaces WHERE id=$1`, [workspaceId]);
  if (!w) throw notFound("Workspace");
  return { ...w.brand_settings, brandName: w.brand_settings.brandName || w.name };
}

export type Draft = GeneratedContent & {
  source: "template" | "ai";
  angle: Angle;
  destinationUrl: string | null;
  mediaAssetId: string | null;
  renderWarnings: string[];
  generator: Record<string, unknown>;
};

/** Generates copy (AI if configured, else deterministic), validates it, and renders the graphic. */
export async function generateDraft(workspaceId: string, productId: string, opts: { angle?: Angle; variant?: number; useAi?: boolean; withGraphic?: boolean; avoidSimilar?: boolean } = {}): Promise<Draft> {
  const product = await loadProductFacts(workspaceId, productId);
  const brand = await loadBrand(workspaceId);
  const angle = opts.angle ?? ANGLES[(opts.variant ?? 0) % ANGLES.length]!;
  const recent = opts.avoidSimilar
    ? (await q<{ caption: string }>(`SELECT r.caption FROM post_revisions r JOIN posts p ON p.latest_revision_id=r.id WHERE p.workspace_id=$1 AND p.status <> 'CANCELLED' ORDER BY r.created_at DESC LIMIT 30`, [workspaceId])).map((r) => r.caption)
    : [];

  let content: GeneratedContent | null = null;
  let source: "template" | "ai" = "template";
  if (opts.useAi !== false) {
    content = await aiContent(workspaceId, product, brand, angle);
    if (content) source = "ai";
  }
  let variant = opts.variant ?? 0;
  let usedAngle: Angle = angle;
  if (!content) {
    content = templateContent(product, brand, angle, variant);
    // Skip near-identical posts: first rotate approved facts, then move to the next content angle.
    const order = [angle, ...ANGLES.filter((a) => a !== angle)];
    search: for (const a of order) {
      for (let i = 0; i < Math.max(1, product.approvedFacts.length); i++) {
        const candidate = templateContent(product, brand, a, (opts.variant ?? 0) + i);
        if (!recent.some((r) => similarity(r, candidate.caption) > 0.8)) {
          content = candidate;
          usedAngle = a;
          variant = (opts.variant ?? 0) + i;
          break search;
        }
      }
    }
  }
  if (recent.some((r) => similarity(r, content!.caption) > 0.9)) throw new AppError("DUPLICATE_CONTENT", "Generated content is too similar to a recent post. Add more approved facts or edit manually.", 409);

  const destinationUrl = product.purchaseUrl && product.urlConfirmed ? product.purchaseUrl : null;
  const check = checkCaption(content.caption, content.hashtags, destinationUrl, brand.forbiddenClaims);
  if (!check.ok) throw new AppError("CONTENT_INVALID", check.errors.join("; "), 422);

  let mediaAssetId: string | null = null;
  let renderWarnings: string[] = [];
  if (opts.withGraphic !== false) {
    const g = await renderTemplate(workspaceId, {
      templateId: content.templateId, brandName: brand.brandName, accentColor: brand.accentColor, headline: content.headline,
      subheadline: content.subheadline, benefits: content.benefits, cta: content.cta, footerUrl: destinationUrl ?? undefined,
      coverPath: product.coverPath,
    });
    mediaAssetId = g.assetId;
    renderWarnings = g.warnings;
  }
  return {
    ...content, source, angle: usedAngle, destinationUrl, mediaAssetId, renderWarnings,
    generator: { kind: source, angle: usedAngle, variant, templateId: content.templateId, templateVersion: TEMPLATE_VERSION, factsVersion: product.factsVersion, productId, altText: `${content.headline}. ${content.subheadline ?? ""}`.trim() },
  };
}

export async function renderTemplate(workspaceId: string, input: Parameters<typeof renderGraphic>[0]) {
  try {
    const r = await renderGraphic(input);
    const a = await storeRendered(workspaceId, r.png, r.width, r.height, input.templateId, TEMPLATE_VERSION);
    return { assetId: a.id, warnings: r.warnings };
  } catch (e) {
    if (e instanceof TextOverflowError) throw new AppError("TEXT_OVERFLOW", e.message, 422);
    throw e;
  }
}
