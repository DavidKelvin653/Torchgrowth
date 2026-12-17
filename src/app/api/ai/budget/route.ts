import { authed, wsOf } from "@/lib/api";
import { setBudget } from "@/ai/config";
import { usageReport } from "@/ai/engine";

export const GET = authed(async ({ req, user }) => usageReport((await wsOf(req, user)).id));
export const PUT = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await setBudget(ws.id, user.id, await req.json().catch(() => null));
  return { ok: true };
});
