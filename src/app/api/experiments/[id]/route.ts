import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { cancelExperiment, evaluateExperiment } from "@/domain/growth";

// { action: "evaluate" } recomputes from stored metrics now; { action: "cancel" } stops a draft/running experiment.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "experiment action", 120, 3600);
  const id = z.string().uuid().parse(params.id);
  const b = await body(req, z.object({ action: z.enum(["evaluate", "cancel"]) }).strict());
  if (b.action === "cancel") { await cancelExperiment(ws.id, `user:${user.id}`, id); return { ok: true }; }
  return evaluateExperiment(ws.id, id);
});
