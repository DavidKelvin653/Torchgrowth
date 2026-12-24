import { DateTime } from "luxon";
import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { saveBriefing } from "@/domain/briefing";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.discriminatedUnion("op", [z.object({ op: z.literal("now"), period: z.enum(["daily", "weekly"]) }).strict(), z.object({ op: z.literal("settings"), daily: z.boolean(), weekly: z.boolean(), hour: z.number().int().min(0).max(23) }).strict()]));
  if (b.op === "now") { await limit(user, "briefing", 30, 3600); await saveBriefing(ws.id, ws.timezone, b.period, DateTime.now().setZone(ws.timezone).toISODate()!); return; }
  await q(`INSERT INTO briefing_settings(workspace_id, daily, weekly, hour) VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id) DO UPDATE SET daily=$2, weekly=$3, hour=$4`, [ws.id, b.daily, b.weekly, b.hour]);
});
