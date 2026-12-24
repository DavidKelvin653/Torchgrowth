import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { cookieOptions, createSession, rateLimit, SESSION_COOKIE, WORKSPACE_COOKIE } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { accept } from "@/domain/team";

/** A new person accepts an invitation by choosing a password. This is the only way to create an account besides the owner's. */
export async function POST(req: NextRequest) {
  const fail = (message: string, status: number) => NextResponse.json({ error: { message } }, { status });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(env().APP_BASE_URL).origin && origin !== req.nextUrl.origin) return fail("Cross-site request rejected", 403);
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0]!.trim();
  if (!(await rateLimit(`invite:${sha256Hex(ip).slice(0, 24)}`, 10, 900))) return fail("Too many attempts. Wait 15 minutes.", 429);
  try {
    const b = z.object({ token: z.string().min(20).max(200), password: z.string().max(500) }).strict().parse(await req.json());
    const r = await accept(b.token, { password: b.password });
    const s = await createSession(r.userId);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, s.token, cookieOptions(s.expires));
    res.cookies.set(WORKSPACE_COOKIE, r.workspaceId, cookieOptions(new Date(Date.now() + 365 * 864e5)));
    return res;
  } catch (e) { return e instanceof AppError ? fail(e.message, e.status) : fail(e instanceof ZodError ? e.issues[0]!.message : "Invalid request", 422); }
}
