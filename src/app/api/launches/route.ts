import { authed, limit, wsOf } from "@/lib/api";
import { createLaunch, listLaunches } from "@/domain/launches";

export const GET = authed(async ({ req, user }) => ({ launches: await listLaunches((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "launch create", 30, 3600);
  return createLaunch(ws.id, `user:${user.id}`, await req.json().catch(() => null));
});
