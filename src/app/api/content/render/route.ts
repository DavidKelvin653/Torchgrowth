import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { loadBrand, loadProductFacts, renderTemplate } from "@/domain/content";
import { TEMPLATES } from "@/media/graphics";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "graphic render", 60, 600);
  const b = await body(req, z.object({
    templateId: z.enum(TEMPLATES), productId: z.string().uuid().optional().nullable(), headline: z.string().trim().min(1).max(160),
    subheadline: z.string().max(300).optional(), benefits: z.array(z.string().max(120)).max(3).optional(), cta: z.string().max(40).optional(),
    size: z.enum(["square", "landscape", "portrait", "vertical", "youtube"]).default("square"),
  }));
  const brand = await loadBrand(ws.id);
  const product = b.productId ? await loadProductFacts(ws.id, b.productId) : null;
  const r = await renderTemplate(ws.id, {
    templateId: b.templateId, brandName: brand.brandName, accentColor: brand.accentColor, headline: b.headline, subheadline: b.subheadline,
    benefits: b.benefits, cta: b.cta, footerUrl: product?.urlConfirmed ? product.purchaseUrl ?? undefined : undefined, coverPath: product?.coverPath ?? null, size: b.size,
  });
  return r;
});
