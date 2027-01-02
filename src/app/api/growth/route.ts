import { authed, body, limit, wsOf } from "@/lib/api";
import { GrowthInput, growthOp } from "@/growth/screens";

/** Goals of campaigns, qualified leads and tags, followed phrases and the plan of a month. Nothing here sends, publishes or spends. */
export const POST = authed(async ({ req, user }) => { const ws = await wsOf(req, user); await limit(user, "growth", 300, 3600); return growthOp(ws, `user:${user.id}`, await body(req, GrowthInput)); });
