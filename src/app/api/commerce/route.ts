import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { accrueReferralCommissions, decideAffiliate, draftPromotion, recordOrder, saveProgram, setCommission, setPromotion } from "@/domain/commerce";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "commerce op", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = `user:${user.id}`;
  const id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "order.record": return recordOrder(ws.id, actor, b.order, "owner_entered");
    case "promotion.draft": return draftPromotion(ws.id, actor, b.promotion);
    case "promotion.status": await setPromotion(ws.id, user.id, id(), z.enum(["active", "ended"]).parse(b.status)); return { ok: true };
    case "program.save": await saveProgram(ws.id, actor, b.program); return { ok: true };
    case "affiliate.decide": return decideAffiliate(ws.id, actor, id(), z.enum(["active", "paused", "rejected"]).parse(b.status), typeof b.destinationUrl === "string" && b.destinationUrl ? b.destinationUrl : undefined);
    case "commission.status": await setCommission(ws.id, actor, id(), z.enum(["approved", "paid", "void"]).parse(b.status), typeof b.note === "string" ? b.note.slice(0, 300) : undefined); return { ok: true };
    case "commission.accrue": return { accrued: await accrueReferralCommissions(ws.id) };
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
