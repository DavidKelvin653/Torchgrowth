import { authed, limit, wsOf } from "@/lib/api";
import { change } from "@/ads/ads";

/** The ads manager. Called "promote" in addresses because ad blockers stop anything named "ads". */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "ads", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>; return change(ws, user.id, String(op), b);
});
