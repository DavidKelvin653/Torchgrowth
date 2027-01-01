import { authed, limit } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { change, glance, reveal } from "@/glance/glance";

/** Somebody's own tiles. Each one is checked against the businesses this person may open now. */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "glance", 600, 3600); if (!(await studiosOn())) throw notFound("Page");
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  return op === "read" ? glance(user.id) : op === "show" ? { detail: await reveal(user.id, String(b.id)) } : change(user.id, String(op), b);
});
