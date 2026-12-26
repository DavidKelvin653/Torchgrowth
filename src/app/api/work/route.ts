import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { approveWork, dismissWork, saveWorkSettings } from "@/domain/prepared";

/** Managers approve what Torch prepared. Only the owner decides what Torch may do by itself. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "prepared work", 600, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, id = () => z.string().uuid().parse(b.id);
  switch (b.op) {
    case "approve": return approveWork(ws.id, user.id, id(), z.string().trim().min(1).max(4000).optional().parse(b.text), z.boolean().default(true).parse(b.photos));
    case "dismiss": return dismissWork(ws.id, user.id, id());
    case "settings": if (ws.role !== "owner") throw new AppError("FORBIDDEN_ROLE", "Only the owner decides this", 403); return saveWorkSettings(ws.id, user.id, b.settings);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
