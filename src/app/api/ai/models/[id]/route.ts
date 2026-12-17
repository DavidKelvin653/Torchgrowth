import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { deleteModel } from "@/ai/config";

export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  await deleteModel((await wsOf(req, user)).id, user.id, z.string().uuid().parse(params.id));
  return { ok: true };
});
