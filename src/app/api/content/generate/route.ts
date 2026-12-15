import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { generateDraft } from "@/domain/content";
import { ANGLES } from "@/content/types";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "content generation", 30, 600);
  const b = await body(req, z.object({ productId: z.string().uuid(), angle: z.enum(ANGLES).optional(), variant: z.number().int().min(0).max(1000).optional(), useAi: z.boolean().default(true), withGraphic: z.boolean().default(true) }));
  return { draft: await generateDraft(ws.id, b.productId, { angle: b.angle, variant: b.variant, useAi: b.useAi, withGraphic: b.withGraphic }) };
});
