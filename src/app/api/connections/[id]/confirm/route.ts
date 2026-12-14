import { authed, wsOf } from "@/lib/api";
import { confirmConnection } from "@/domain/connections";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await confirmConnection(user.id, ws.id, params.id);
  return { ok: true };
});
