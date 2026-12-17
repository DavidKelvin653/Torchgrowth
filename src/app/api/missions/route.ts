import { authed, limit, wsOf } from "@/lib/api";
import { createMission, listMissions } from "@/agents/missions";

export const GET = authed(async ({ req, user }) => ({ missions: await listMissions((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "mission create", 30, 3600);
  return { id: await createMission(ws.id, user.id, await req.json().catch(() => null)) };
});
