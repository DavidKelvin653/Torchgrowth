import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { deleteLimit } from "@/ai/config";

export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await deleteLimit(ws.id, user.id, z.string().uuid().parse(params.id));
  return { ok: true };
});
