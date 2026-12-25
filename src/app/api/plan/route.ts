import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { cancelPlan, payNext } from "@/domain/plans";

/** A business's own plan. Only its owner (roles.ts). */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "plan", 30, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as { op?: string };
  if (b.op === "pay") return payNext(ws.id, user.id);
  if (b.op === "cancel") return cancelPlan(ws.id, user.id);
  throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
});
