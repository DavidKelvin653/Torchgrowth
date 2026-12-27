import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { recordPayout, saveCounts, saveSeller, setSale, voidPayout } from "@/payments/commission";

/** People and percentages are the owner's; a manager may correct a sale or write down a payment, but never their own (roles.ts, `notSelf`). */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user), who = { id: user.id, role: ws.role };
  await limit(user, "commission", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (op) {
    case "seller.save": return saveSeller(ws.id, user.id, b.seller);
    case "counts": await saveCounts(ws.id, user.id, b.counts); return { ok: true };
    case "sale.set": return setSale(ws.id, who, b.sale);
    case "paid": return recordPayout(ws.id, who, b.payout);
    case "paid.undo": return voidPayout(ws.id, who, z.string().uuid().parse(b.id));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
