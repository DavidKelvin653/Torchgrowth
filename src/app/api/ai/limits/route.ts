import { authed, wsOf } from "@/lib/api";
import { listLimits, setLimit } from "@/ai/config";

export const GET = authed(async ({ req, user }) => ({ limits: await listLimits((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await setLimit(ws.id, user.id, await req.json().catch(() => null));
  return { ok: true };
});
