import { authed, limit, wsOf } from "@/lib/api";
import { deleteProvider, updateProvider } from "@/ai/config";

export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "AI provider change", 30, 3600);
  await updateProvider(ws.id, user.id, params.id, await req.json().catch(() => null));
  return { ok: true };
});
export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await deleteProvider(ws.id, user.id, params.id);
  return { ok: true };
});
