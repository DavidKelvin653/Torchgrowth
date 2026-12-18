import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { controlAuthorization } from "@/domain/autopublish";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ action: z.enum(["pause", "resume", "revoke", "emergency_stop"]) }).strict());
  return controlAuthorization(ws.id, user.id, z.string().uuid().parse(params.id), b.action);
});
