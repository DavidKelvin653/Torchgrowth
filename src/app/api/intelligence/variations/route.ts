import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { ANGLES } from "@/content/types";
import { prepareVariations } from "@/domain/intelligence";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "variations", 10, 3600);
  const b = await body(req, z.object({ productId: z.string().uuid(), connectionId: z.string().uuid(), angles: z.array(z.enum(ANGLES)).min(2).max(3) }));
  return prepareVariations(ws.id, user.id, b);
});
