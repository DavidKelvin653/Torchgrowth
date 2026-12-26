import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { book, settleBooking } from "@/sales/bookings";
import { importList } from "@/sales/list-save";
import { addItem, closeWant, saveItem } from "@/sales/match";
import { changePhoto } from "@/sales/photos";
import { planSetup, saveSetup, startSales } from "@/sales/setup";

const id = z.string().uuid();
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "sales op", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (op) {
    case "plan": return planSetup(b.text);
    case "start": return startSales(ws.id, user.id, b.start);
    case "settings": return saveSetup(ws.id, user.id, z.string().max(30).parse(b.industry), b.settings);
    case "item.add": return addItem(ws.id, user.id, b.item);
    case "items.import": if (Number(req.headers.get("content-length") ?? 0) > 1024 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "This list is too long. Send it in smaller parts.", 413); return importList(ws.id, user.id, b.list);
    case "item.save": return saveItem(ws.id, user.id, id.parse(b.id), b.item);
    case "photo.add": case "photo.remove": case "photo.first": return changePhoto(ws.id, user.id, op.slice(6) as "add", b);
    case "want.close": return closeWant(ws.id, user.id, id.parse(b.id));
    // The customer hears about it through a prepared message, which someone sends with one tap.
    case "book": return book(ws.id, `user:${user.id}`, { ...z.object({ contactId: id, productId: id.nullable().default(null), startsAt: z.string(), move: id.nullable().default(null) }).strict().parse(b.booking), tell: true });
    case "booking.status": return settleBooking(ws.id, user.id, id.parse(b.id), b.status);
    default: throw new AppError("BAD_OP", "Unknown action", 422);
  }
});
