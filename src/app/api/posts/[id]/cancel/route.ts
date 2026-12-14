import { authed, wsOf } from "@/lib/api";
import { tx } from "@/lib/db";
import { cancelPost } from "@/domain/posts";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await tx((c) => cancelPost(c, ws.id, params.id, `user:${user.id}`));
  return { ok: true };
});
