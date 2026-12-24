import { authed, body, wsOf } from "@/lib/api";
import { PolicyInput, setPolicy } from "@/agents/autonomy";

export const POST = authed(async ({ req, user }) => { const ws = await wsOf(req, user); return setPolicy(ws.id, user.id, await body(req, PolicyInput)); });
