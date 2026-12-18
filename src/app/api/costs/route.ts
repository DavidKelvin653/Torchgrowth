import { authed, limit, wsOf } from "@/lib/api";
import { addCost, listCosts } from "@/domain/attribution";

export const GET = authed(async ({ req, user }) => ({ costs: await listCosts((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "cost entry", 120, 3600);
  return addCost(ws.id, `user:${user.id}`, await req.json().catch(() => null));
});
