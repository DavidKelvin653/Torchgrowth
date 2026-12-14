import { authed, wsOf } from "@/lib/api";
import { ownerVerifyPublication } from "@/domain/publish";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await ownerVerifyPublication(ws.id, params.id, user.id);
  return { ok: true };
});
