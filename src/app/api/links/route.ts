import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { conversionStats, createTrackedLink } from "@/domain/conversions";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return conversionStats(ws.id, Math.min(365, Number(req.nextUrl.searchParams.get("days") ?? 30) || 30));
});

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "link create", 60, 3600);
  const b = await body(req, z.object({ destinationUrl: z.string().max(500), label: z.string().max(120).optional(), productId: z.string().uuid().nullable().optional(), postId: z.string().uuid().nullable().optional(), platform: z.enum(["linkedin", "youtube", "instagram", "facebook", "tiktok", "other"]).nullable().optional(), campaignId: z.string().uuid().nullable().optional(), appendClickId: z.boolean().optional() }));
  return createTrackedLink(ws.id, user.id, b);
});
