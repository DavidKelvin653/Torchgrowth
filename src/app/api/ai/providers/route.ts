import { authed, limit, wsOf } from "@/lib/api";
import { createProvider, listProviders } from "@/ai/config";

export const GET = authed(async ({ req, user }) => ({ providers: await listProviders((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "AI provider change", 30, 3600);
  return createProvider(ws.id, user.id, await req.json().catch(() => null));
});
