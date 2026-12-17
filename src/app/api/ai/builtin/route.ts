import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { setAllowBuiltin } from "@/ai/config";

export const PUT = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ allow: z.boolean() }).strict());
  await setAllowBuiltin(ws.id, user.id, b.allow);
  return { ok: true };
});
