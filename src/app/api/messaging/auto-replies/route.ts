import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { answerFor, FOOTER, saveAutoRules } from "@/messaging/auto-reply";

/** Owner only: these are the only messages Torch sends without asking first. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "auto replies", 200, 3600);
  const b = await body(req, z.discriminatedUnion("op", [z.object({ op: z.literal("save"), settings: z.unknown() }).strict(), z.object({ op: z.literal("try"), question: z.string().trim().min(1).max(500) }).strict()]));
  if (b.op === "save") { await saveAutoRules(ws.id, user.id, b.settings); return { ok: true }; }
  const v = await answerFor(ws.id, b.question);
  return v.send ? { send: true, text: `${v.text}\n\n${FOOTER}` } : { send: false, to: v.to, reason: v.reason };
});
