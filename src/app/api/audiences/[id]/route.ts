import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { deleteAudience, saveAudience } from "@/domain/brands";

const id = (v: string) => z.string().uuid().parse(v);
export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  return saveAudience(ws.id, user.id, await req.json().catch(() => null), id(params.id));
});
export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  await deleteAudience((await wsOf(req, user)).id, user.id, id(params.id));
  return { ok: true };
});
