import { authed, limit } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { draftTorch, publish, withdraw } from "@/domain/privacy";

/** The notice of Torch itself. Only the owner of this installation (roles.ts, INSTALLATION). */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "privacy", 120, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (b.op) {
    case "draft": return { body: draftTorch(b.about) };
    case "publish": return publish(null, user.id, b.notice);
    case "withdraw": return withdraw(null, user.id);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
