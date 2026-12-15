import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { startLinkedInConnect } from "@/domain/connections";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "connection", 20, 3600);
  const b = await body(req, z.object({ reconnectConnectionId: z.string().uuid().optional() }));
  return { url: await startLinkedInConnect(user.id, ws.id, b.reconnectConnectionId) };
});
