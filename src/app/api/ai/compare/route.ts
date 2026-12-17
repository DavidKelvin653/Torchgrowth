import { authed, limit, wsOf } from "@/lib/api";
import { compareModels } from "@/ai/compare";

// Same prompt to 2–3 models; each call is budgeted and recorded like any other.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "model comparison", 20, 3600);
  return { results: await compareModels(ws.id, user.id, await req.json().catch(() => null)) };
});
