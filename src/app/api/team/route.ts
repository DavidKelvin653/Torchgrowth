import { authed, body, limit, wsOf } from "@/lib/api";
import { Invite, invite } from "@/domain/team";

export const POST = authed(async ({ req, user }) => { const ws = await wsOf(req, user); await limit(user, "invitation", 20, 3600); return invite(ws.id, user.id, await body(req, Invite)); });
