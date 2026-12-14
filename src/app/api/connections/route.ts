import { authed, wsOf } from "@/lib/api";
import { listConnections, publicConnection } from "@/domain/connections";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { connections: (await listConnections(ws.id)).map(publicConnection) };
});
