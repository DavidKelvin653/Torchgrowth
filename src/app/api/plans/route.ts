import { z } from "zod";
import { authed } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { archivePlan, giveDays, makePromo, movePlan, saveBilling, savePlan, setComp, setDiscount, stopPromo } from "@/domain/plans";

/** Plans, prices, discounts and free time for every business. Only the owner of this installation (roles.ts, INSTALLATION). */
export const POST = authed(async ({ req, user }) => {
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const id = () => z.string().uuid().parse(b.id);
  switch (b.op) {
    case "settings": return saveBilling(user.id, b.settings);
    case "plan": return savePlan(user.id, b.plan);
    case "plan.remove": return archivePlan(user.id, id());
    case "code": return makePromo(user.id, b.promo);
    case "code.stop": return stopPromo(user.id, id());
    case "days": return giveDays(user.id, id(), z.number().parse(b.days));
    case "discount": return setDiscount(user.id, id(), b.discount);
    case "free": return setComp(user.id, id(), z.boolean().parse(b.on), z.string().trim().max(200).nullish().parse(b.note) ?? null);
    case "move": return movePlan(user.id, id(), b.choice);
  }
  throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
});
