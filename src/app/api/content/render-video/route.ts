import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { q1 } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { requestTemplateVideo } from "@/domain/assets";

// Queues a 15–30 s template video render on the worker (CPU, no paid API). Poll GET /api/assets/:id.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "video render", 10, 3600);
  const b = await body(req, z.object({
    productId: z.string().uuid().nullable().default(null), headline: z.string().trim().min(1).max(160), subheadline: z.string().max(300).optional(),
    benefits: z.array(z.string().max(120)).max(3).optional(), cta: z.string().max(40).optional(),
    motion: z.boolean().default(true), aspect: z.enum(["square", "vertical"]).default("square"), audioAssetId: z.string().uuid().nullable().default(null),
  }));
  if (b.productId && !(await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=$2 AND status='ACTIVE'`, [ws.id, b.productId]))) throw notFound("Product");
  const a = await requestTemplateVideo(ws.id, user.id, b);
  return { assetId: a.id, status: a.validation_status };
});
