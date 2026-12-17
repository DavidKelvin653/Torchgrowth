import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { runBot, ensureBots } from "@/domain/bots/runtime";
import { BOT_KEYS } from "@/domain/bots/types";

// Owner-triggered run ("Run now"). Same safeguards as scheduled runs (daily cap, availability, logging).
export const POST = authed<{ bot: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "bot run", 30, 3600);
  const key = z.enum(BOT_KEYS).parse(params.bot);
  await ensureBots(ws.id);
  return runBot(ws.id, key, { manual: true });
});
