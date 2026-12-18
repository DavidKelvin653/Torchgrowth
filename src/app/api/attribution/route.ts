import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { campaignIntelligence, MODELS } from "@/domain/attribution";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const p = req.nextUrl.searchParams;
  return campaignIntelligence(ws.id, { days: Number(p.get("days") ?? 30) || 30, model: z.enum(MODELS).catch("last_touch").parse(p.get("model") ?? undefined) });
});
