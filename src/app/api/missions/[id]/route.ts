import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { getMission, missionAction } from "@/agents/missions";

const id = (v: string) => z.string().uuid().parse(v);
export const GET = authed<{ id: string }>(async ({ req, user, params }) => getMission((await wsOf(req, user)).id, id(params.id)));
// Owner controls: pause, resume, cancel, run_now.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "mission action", 60, 3600);
  const b = await body(req, z.object({ action: z.enum(["pause", "resume", "cancel", "run_now"]) }).strict());
  await missionAction(ws.id, user.id, id(params.id), b.action);
  return { ok: true };
});
