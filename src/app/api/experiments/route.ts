import { authed, limit, wsOf } from "@/lib/api";
import { createExperiment, listExperiments } from "@/domain/growth";

export const GET = authed(async ({ req, user }) => ({ experiments: await listExperiments((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "experiment create", 60, 3600);
  return createExperiment(ws.id, `user:${user.id}`, await req.json().catch(() => null));
});
