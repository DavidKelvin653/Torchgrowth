import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { atLeast } from "@/lib/roles";
import { cancelOrder, changeOrder, confirmOrder, counterSale, createOrder, sendOrder, sendOut, setPlan, setProgress, setStep, tellCustomer } from "@/orders/orders";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "orders", 600, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = `user:${user.id}`, id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "create": return createOrder(ws.id, actor, b.order);
    case "change": return changeOrder(ws.id, actor, id(), b.order);
    case "send": return sendOrder(ws.id, user.id, id(), true);
    case "link": return sendOrder(ws.id, user.id, id(), false);
    case "confirm": return confirmOrder(ws.id, actor, id());
    case "progress": return setProgress(ws.id, actor, id(), z.enum(["ready", "delivered"]).parse(b.to));
    case "step": return setStep(ws.id, actor, id(), z.string().max(40).nullable().parse(b.step ?? null));
    case "plan": return setPlan(ws.id, actor, id(), b.plan);
    case "out": return sendOut(ws.id, actor, id(), b.courier ?? null);
    case "tell": return tellCustomer(ws.id, id(), String(b.kind));
    case "cancel": return cancelOrder(ws.id, actor, id());
    // Staff sell at the saved prices. Only a manager sells at another price.
    case "sell": return counterSale(ws.id, { id: user.id, name: user.email }, b.sale, atLeast(ws.role, "manager"));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
