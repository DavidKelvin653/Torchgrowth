import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { addItem, approvePay, cancelSlip, giveAdvance, recordPay, savePayday, saveStaff, stopItem, voidAdvance, voidPay } from "@/payments/payroll";

/** Everything about pay is the owner's (roles.ts). */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "payroll", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "staff.save": return saveStaff(ws.id, user.id, b.staff);
    case "payday": return savePayday(ws.id, user.id, b.day);
    case "item.add": return addItem(ws.id, user.id, b.item);
    case "item.stop": return stopItem(ws.id, user.id, id());
    case "advance": return giveAdvance(ws.id, user.id, b.advance);
    case "advance.undo": return voidAdvance(ws.id, user.id, id());
    case "decide": return approvePay(ws.id, user.id, b.decision);
    case "slip.cancel": return cancelSlip(ws.id, user.id, id());
    case "paid": return recordPay(ws, user.id, b.payment);
    case "paid.undo": return voidPay(ws.id, user.id, id());
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
