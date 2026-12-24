import { NextResponse } from "next/server";
import { z } from "zod";
import { authed, body, limit } from "@/lib/api";
import { cookieOptions, WORKSPACE_COOKIE } from "@/lib/auth";
import { accept } from "@/domain/team";

/** Someone who already has an account and is signed in. */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "invitation", 20, 3600);
  const r = await accept((await body(req, z.object({ token: z.string().min(20).max(200) }).strict())).token, { userId: user.id, email: user.email });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(WORKSPACE_COOKIE, r.workspaceId, cookieOptions(new Date(Date.now() + 365 * 864e5)));
  return res;
});
