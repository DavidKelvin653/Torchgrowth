import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { archiveVariant, changeStock, countStock, saveVariant, trackProduct } from "@/orders/stock";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "stock", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = `user:${user.id}`, id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "track": return trackProduct(ws.id, actor, b.product);
    case "edit": return saveVariant(ws.id, actor, id(), b.variant);
    case "archive": return archiveVariant(ws.id, actor, id());
    case "change": return changeStock(ws.id, actor, id(), b.change);
    case "count": return countStock(ws.id, actor, b.rows);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
