import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { addTarget, addTeam, decide, recordPayout, saveRule, saveSeller, saveSettings, setSale, stopTarget, stopTeam, voidPayout } from "@/payments/commission";

/** People, rates, teams and goals are the owner's. A manager may approve, correct a sale or write down a payment, but never their own (roles.ts, `notSelf`). */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user), who = { id: user.id, role: ws.role };
  await limit(user, "commission", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "seller.save": return saveSeller(ws.id, user.id, b.seller);
    case "rate": return saveRule(ws.id, user.id, b.rate);
    case "team.add": return addTeam(ws.id, user.id, b.team);
    case "team.stop": return stopTeam(ws.id, user.id, id());
    case "goal.add": return addTarget(ws.id, user.id, b.goal);
    case "goal.stop": return stopTarget(ws.id, user.id, id());
    case "settings": await saveSettings(ws.id, user.id, b.settings); return { ok: true };
    case "sale.set": return setSale(ws.id, who, b.sale);
    case "decide": return decide(ws, who, b.decision);
    case "paid": return recordPayout(ws, who, b.payout);
    case "paid.undo": return voidPayout(ws.id, who, id());
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
