import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { draftMilestone, skipMilestone } from "@/domain/launches";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "milestone action", 60, 3600);
  const id = z.string().uuid().parse(params.id);
  const b = await body(req, z.discriminatedUnion("action", [z.object({ action: z.literal("draft"), connectionIds: z.array(z.string().uuid()).min(1).max(5) }).strict(), z.object({ action: z.literal("skip") }).strict()]));
  if (b.action === "skip") { await skipMilestone(ws.id, id); return { ok: true }; }
  return draftMilestone(ws.id, `user:${user.id}`, user.id, id, b.connectionIds);
});
