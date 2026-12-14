import { authed, wsOf } from "@/lib/api";
import { authorizeCampaign } from "@/domain/campaigns";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  return (await authorizeCampaign(ws.id, params.id, user.id)) ?? { ok: true };
});
