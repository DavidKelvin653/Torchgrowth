import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { createCarousel } from "@/domain/assets";
import { loadBrand, loadProductFacts } from "@/domain/content";

// Builds a LinkedIn PDF carousel (document post) from owner-approved points. CPU only, no paid API.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "carousel render", 20, 3600);
  const b = await body(req, z.object({
    productId: z.string().uuid().nullable().default(null), title: z.string().trim().min(1).max(160), subtitle: z.string().max(300).optional(),
    points: z.array(z.string().trim().min(1).max(200)).min(1).max(8), cta: z.string().max(40).optional(),
  }));
  const brand = await loadBrand(ws.id);
  const product = b.productId ? await loadProductFacts(ws.id, b.productId) : null;
  return createCarousel(ws.id, user.id, {
    brandName: brand.brandName, accentColor: brand.accentColor, title: b.title, subtitle: b.subtitle, points: b.points, cta: b.cta,
    footerUrl: product?.urlConfirmed ? product.purchaseUrl ?? undefined : undefined, coverPath: product?.coverPath ?? null,
  });
});
