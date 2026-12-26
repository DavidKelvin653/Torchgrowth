import { z } from "zod";
import { authed } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { block, closeReports, review } from "@/market/service";

/** Installation owner only (INSTALLATION in roles.ts). */
export const POST = authed(async ({ req, user }) => {
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (op) {
    case "review": return review(user, b);
    case "block": return block(user, b);
    case "reports.close": return closeReports(user, z.string().uuid().parse(b.id));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
