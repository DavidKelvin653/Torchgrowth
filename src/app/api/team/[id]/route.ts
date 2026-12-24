import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { changeMember, revokeInvite } from "@/domain/team";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user), id = z.string().uuid().parse(params.id);
  const b = await body(req, z.object({ action: z.enum(["manager", "editor", "viewer", "remove", "revoke_invite"]) }).strict());
  if (b.action === "revoke_invite") await revokeInvite(ws.id, user.id, id); else await changeMember(ws.id, user.id, id, b.action);
});
