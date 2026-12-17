import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { decideApproval } from "@/agents/guardian";

// Owner decision. Approve executes the exact approved action once, re-checking every Guardian rule.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "agent approval", 60, 3600);
  const b = await body(req, z.object({ decision: z.enum(["approve", "reject"]) }));
  return decideApproval(ws.id, user.id, z.string().uuid().parse(params.id), b.decision, ws.timezone);
});
