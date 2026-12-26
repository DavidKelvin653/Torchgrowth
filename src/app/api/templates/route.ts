import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { add, addFile, report, share, update, withdraw } from "@/market/service";

/** Templates of this business: sharing, adding, new versions. The review has its own route for the owner of this installation. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "template op", 60, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (op) {
    case "share": return share(ws.id, user, b);
    case "withdraw": return withdraw(ws.id, user.id, z.string().uuid().parse(b.id));
    case "add": return add(ws.id, user.id, b);
    case "add.file": return addFile(ws.id, user.id, b.doc);
    case "update": return update(ws.id, user.id, b);
    case "report": return report(ws.id, user.id, b);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
