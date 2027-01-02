import { authed, limit } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { change, flags, handoff } from "@/network/network";

/** A member's own part of the network. No business is asked and none gains anything by it. */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "network", 200, 3600); const [on, f] = await Promise.all([studiosOn(), flags()]), { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  // Leaving, blocking and reporting keep working for somebody who is in it, even after the owner closed it.
  if (!on || !(op === "handoff" ? f.helpers : f.members || op === "leave" || op === "block" || op === "report")) throw notFound("Page");
  return op === "handoff" ? handoff(user.id, b) : change(user.id, String(op), b);
});
