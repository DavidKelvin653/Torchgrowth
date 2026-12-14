import { NextResponse } from "next/server";
import { authed } from "@/lib/api";
import { destroySession, SESSION_COOKIE, cookieOptions } from "@/lib/auth";

export const POST = authed(async ({ user }) => {
  await destroySession(user.sessionHash);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  return res;
});
