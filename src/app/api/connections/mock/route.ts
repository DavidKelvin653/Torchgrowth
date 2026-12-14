import { authed, wsOf } from "@/lib/api";
import { connectMock } from "@/domain/connections";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { connectionId: await connectMock(user.id, ws.id) };
});
