import { authed, limit, wsOf } from "@/lib/api";
import { checkProvider } from "@/ai/config";

// Lists the provider's models (no tokens generated, no cost) and records the result.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "AI provider check", 20, 3600);
  return checkProvider(ws.id, params.id);
});
