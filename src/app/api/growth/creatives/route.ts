import { authed, body, limit, wsOf } from "@/lib/api";
import { CreativeInput, creativeOp } from "@/growth/creatives";

/** Makes, changes and keeps advertising pictures. They are drawn here; nothing is published or spent. */
export const POST = authed(async ({ req, user }) => { const ws = await wsOf(req, user), b = await body(req, CreativeInput); await limit(user, "growth creative", 60, 600); return creativeOp(ws, b); });
