import { authed, wsOf } from "@/lib/api";
import { listAudiences, saveAudience } from "@/domain/brands";

export const GET = authed(async ({ req, user }) => ({ audiences: await listAudiences((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return saveAudience(ws.id, user.id, await req.json().catch(() => null));
});
