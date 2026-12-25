import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { cancelPlan, choosePlan, payNext, stopAutopay, usePromo } from "@/domain/plans";
import { z } from "zod";

/** A business's own plan. Only its owner (roles.ts). */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "plan", 30, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (b.op === "pay") return payNext(ws.id, user.id, z.string().max(1000).nullish().parse(b.agreed) ?? null);
  if (b.op === "choose") return choosePlan(ws.id, user.id, b.choice);
  if (b.op === "autopay.stop") return stopAutopay(ws.id, user.id);
  if (b.op === "code") { await limit(user, "plan code", 10, 3600); return usePromo(ws.id, user.id, z.string().max(60).parse(b.code)); }
  if (b.op === "cancel") return cancelPlan(ws.id, user.id);
  throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
});
