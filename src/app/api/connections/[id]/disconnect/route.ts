import { authed, wsOf } from "@/lib/api";
import { disconnectConnection } from "@/domain/connections";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  return disconnectConnection(user.id, ws.id, params.id);
});
