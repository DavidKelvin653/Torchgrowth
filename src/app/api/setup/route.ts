import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { firstInvoice, importItems, importPeople, saveFacts, savePay } from "@/domain/setup";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "set-up", 120, 3600);
  if (Number(req.headers.get("content-length") ?? 0) > 512 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "This list is too long. Send it in smaller parts.", 413);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, actor = `user:${user.id}`;
  switch (op) {
    case "items": return importItems(ws.id, actor, b.list);
    case "people": return importPeople(ws.id, actor, b.list);
    case "pay": return savePay(ws.id, user.id, b.pay);
    case "facts": return saveFacts(ws.id, user.id, b.facts);
    case "invoice": return firstInvoice(ws.id, user.id, b.invoice);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
