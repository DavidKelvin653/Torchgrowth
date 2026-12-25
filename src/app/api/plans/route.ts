import { z } from "zod";
import { authed } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { giveDays, saveBilling } from "@/domain/plans";

/** Price and free time for every business. Only the owner of this installation (roles.ts, INSTALLATION). */
export const POST = authed(async ({ req, user }) => {
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (b.op === "settings") return saveBilling(user.id, b.settings);
  if (b.op === "days") return giveDays(user.id, z.string().uuid().parse(b.id), z.number().parse(b.days));
  throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
});
