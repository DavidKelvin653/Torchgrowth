import { z } from "zod";
import { authed, body, limit } from "@/lib/api";
import { completeAccountChoice } from "@/domain/connections";

// Completes a connection after the owner chose one or more accounts (Facebook Pages, Instagram accounts).
export const POST = authed(async ({ req, user }) => {
  await limit(user, "connection", 20, 3600);
  const key = z.string().min(1).max(120);
  const b = await body(req, z.object({ choiceId: z.string().uuid(), sub: key.optional(), keys: z.array(key).min(1).max(50).optional() }).strict().refine((x) => x.sub || x.keys, "Select at least one account"));
  return completeAccountChoice(user.id, b.choiceId, b.keys ?? b.sub!);
});
