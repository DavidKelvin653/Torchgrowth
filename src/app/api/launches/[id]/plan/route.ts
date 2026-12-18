import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { planLaunch } from "@/domain/launches";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "launch plan", 30, 3600);
  return planLaunch(ws.id, `user:${user.id}`, z.string().uuid().parse(params.id), ws.timezone);
});
