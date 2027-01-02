import { authed, limit, wsOf } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { change, listenOn } from "@/listen/listen";

/** Listening. Nothing here posts, sends or pays: after a yes the person posts the text themselves and says so. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "listen", 300, 3600); if (!(await listenOn())) throw notFound("Page");
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>; return change(ws, user.id, String(op), b);
});
