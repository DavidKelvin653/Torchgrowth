import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { moveDeal, STAGES } from "@/domain/customers";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ stage: z.enum(STAGES), lostReason: z.string().max(300).optional() }).strict());
  await moveDeal(ws.id, `user:${user.id}`, z.string().uuid().parse(params.id), b.stage, b.lostReason);
  return { ok: true };
});
