import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { updateBot } from "@/domain/bots/runtime";
import { BOT_KEYS } from "@/domain/bots/types";

export const PATCH = authed<{ bot: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const key = z.enum(BOT_KEYS).parse(params.bot);
  const b = await body(req, z.object({
    enabled: z.boolean().optional(), intervalMinutes: z.number().int().min(5).max(10080).optional(), dailyRunLimit: z.number().int().min(1).max(288).optional(),
    config: z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length < 4000, "Config too large").optional(),
  }));
  await updateBot(ws.id, key, user.id, b);
  return { ok: true };
});
