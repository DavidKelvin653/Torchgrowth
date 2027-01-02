import { authed, limit } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { groupOp } from "@/network/groups";
import { change, flags, handoff } from "@/network/network";
import { reviewOp } from "@/network/reviews";

/** A member's own part of the network. No business is asked and none gains anything by it. */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "network", 200, 3600); const [on, f] = await Promise.all([studiosOn(), flags()]), { op: raw, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, op = String(raw), part = op.split(".")[0];
  // Leaving, taking back, blocking and reporting keep working for somebody who is in it, even after the owner closed it.
  const open = ["leave", "block", "report", "group.leave", "review.withdraw", "review.stop"].includes(op) || (op === "handoff" ? f.helpers : part === "group" || part === "post" ? f.groups : part === "event" ? f.events : part === "review" ? f.reviews : f.members);
  if (!on || !open) throw notFound("Page");
  return op === "handoff" ? handoff(user.id, b) : part === "group" || part === "post" || part === "event" ? groupOp(user.id, op, b) : part === "review" ? reviewOp(user.id, op, b) : change(user.id, op, b);
});
