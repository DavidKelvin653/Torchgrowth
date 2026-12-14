import { authed, wsOf } from "@/lib/api";
import { resumeCampaign } from "@/domain/campaigns";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  return (await resumeCampaign(ws.id, params.id, user.id)) ?? { ok: true };
});
