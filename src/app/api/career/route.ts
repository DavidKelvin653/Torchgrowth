import { authed, limit, wsOf } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { change } from "@/career/store";

/** One person's own career. The business in the request only gives the time zone: it never decides whose record is opened, and nobody in it can see one. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "career", 600, 3600); if (!(await studiosOn())) throw notFound("Page");
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (op === "item.read" || op === "job.read" || op === "job.check") await limit(user, "career read", 60, 3600);
  return change(user.id, ws.timezone, String(op), b);
});
