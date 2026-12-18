import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { deleteCost } from "@/domain/attribution";

export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await deleteCost(ws.id, `user:${user.id}`, z.string().uuid().parse(params.id));
  return { ok: true };
});
