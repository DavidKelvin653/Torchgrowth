import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { prescribe } from "@/domain/doctor";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const r = await prescribe(ws.id, (await body(req, z.object({ check: z.string().max(30) }).strict())).check);
  if (!r) throw new AppError("NOTHING_TO_FIX", "This check no longer shows a problem", 409);
  if (!r.id) throw new AppError("RECENTLY_DECIDED", "You decided on this fix recently. It can be prepared again later.", 409);
  return r;
});
