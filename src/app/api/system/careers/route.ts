import { z } from "zod";
import { authed, body } from "@/lib/api";
import { audit } from "@/lib/audit";
import { given, setCap } from "@/career/credits";
import { AppError } from "@/lib/errors";

/** How many coaching credits may be given out in total, over everybody. 0 is off. It never goes below what people already have. */
export const POST = authed(async ({ req, user }) => {
  const { cap } = await body(req, z.object({ cap: z.number().int().min(0).max(100_000) }).strict()), n = await given();
  if (cap && cap < n) throw new AppError("TOO_LOW", `${n} credits were given out already. Choose at least ${n}, or 0 to stop.`, 422);
  await setCap(cap); await audit({ actor: `user:${user.id}`, action: "system.career_credits", metadata: { cap } }); return { cap };
});
