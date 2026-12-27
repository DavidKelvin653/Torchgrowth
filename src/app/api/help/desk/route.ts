import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { answer, closeQuestion, saveSupport } from "@/domain/support";

/** Only the owner of this installation (roles.ts, INSTALLATION). */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "support desk", 300, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (b.op) {
    case "settings": return saveSupport(user.id, (await wsOf(req, user)).timezone, b.support);
    case "answer": return answer(user.id, b.message);
    case "close": return closeQuestion(user.id, z.string().uuid().parse(b.id));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
