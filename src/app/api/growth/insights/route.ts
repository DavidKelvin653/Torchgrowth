import { authed, wsOf } from "@/lib/api";
import { growthInsights } from "@/domain/growth";

export const GET = authed(async ({ req, user }) => { const ws = await wsOf(req, user); return growthInsights(ws.id, ws.timezone); });
