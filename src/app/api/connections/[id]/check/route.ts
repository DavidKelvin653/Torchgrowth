import { authed, limit, wsOf } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { checkConnections } from "@/domain/ops";

// Live token check against the provider's identity endpoint (no posting).
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "connection check", 20, 3600);
  const [r] = await checkConnections({ onlyId: params.id, workspaceId: ws.id });
  if (!r) throw notFound("Active connection");
  return r;
});
