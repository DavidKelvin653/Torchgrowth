import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { checkCaption, normalizeHashtags } from "@/content/validate";
import { loadBrand } from "@/domain/content";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ caption: z.string().max(5000), hashtags: z.array(z.string()).max(20).default([]), destinationUrl: z.string().nullable().default(null) }));
  const brand = await loadBrand(ws.id);
  return checkCaption(b.caption, normalizeHashtags(b.hashtags), b.destinationUrl, brand.forbiddenClaims);
});
