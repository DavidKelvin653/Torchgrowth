import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { makePasswordLink, makeSignupLink, stopSignupLink } from "@/domain/signup";

/** Only the owner of this installation (roles.ts, INSTALLATION). */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "sign-up links", 60, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "link": return makeSignupLink(user.id, b.link);
    case "stop": return stopSignupLink(user.id, id());
    case "password": return makePasswordLink(user.id, id());
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
