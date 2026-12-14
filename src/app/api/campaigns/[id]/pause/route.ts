import { authed, wsOf } from "@/lib/api";
import { pauseCampaign } from "@/domain/campaigns";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  return (await pauseCampaign(ws.id, params.id, user.id)) ?? { ok: true };
});
