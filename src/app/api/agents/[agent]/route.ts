import { authed, wsOf } from "@/lib/api";
import { setAgentSetting } from "@/ai/config";

export const PATCH = authed<{ agent: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await setAgentSetting(ws.id, user.id, params.agent, await req.json().catch(() => null));
  return { ok: true };
});
