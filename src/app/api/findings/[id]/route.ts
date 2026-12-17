import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { setFindingStatus } from "@/domain/bots/runtime";

export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ status: z.enum(["dismissed", "done", "open"]) }));
  await setFindingStatus(ws.id, params.id, b.status);
  return { ok: true };
});
