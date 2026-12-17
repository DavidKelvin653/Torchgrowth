import { authed, wsOf } from "@/lib/api";
import { listBots } from "@/domain/bots/runtime";
import { BOTS } from "@/domain/bots/registry";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const rows = await listBots(ws.id);
  return { bots: await Promise.all(rows.map(async (b) => ({ ...b, name: BOTS[b.bot].name, purpose: BOTS[b.bot].purpose, availability: await BOTS[b.bot].availability(ws.id) }))) };
});
