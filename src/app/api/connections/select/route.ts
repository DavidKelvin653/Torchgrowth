import { z } from "zod";
import { authed, body, limit } from "@/lib/api";
import { completeAccountChoice } from "@/domain/connections";

// Completes a connection after the owner chose one of several accounts (e.g. Facebook Pages).
export const POST = authed(async ({ req, user }) => {
  await limit(user, "connection", 20, 3600);
  const b = await body(req, z.object({ choiceId: z.string().uuid(), sub: z.string().min(1).max(80) }).strict());
  return completeAccountChoice(user.id, b.choiceId, b.sub);
});
