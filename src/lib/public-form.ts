import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { cookieOptions, createSession, rateLimit, SESSION_COOKIE, WORKSPACE_COOKIE } from "./auth";
import { sha256Hex } from "./crypto";
import { env } from "./env";
import { AppError } from "./errors";
import { log } from "./log";

/** For the few forms someone uses before signing in: same-site only, limited per address, and signed in at the end. */
export async function publicForm(req: NextRequest, name: string, fn: (body: unknown) => Promise<{ userId: string; workspaceId?: string; to: string }>) {
  const fail = (message: string, status: number, code?: string) => NextResponse.json({ error: { message, code } }, { status });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(env().APP_BASE_URL).origin && origin !== req.nextUrl.origin) return fail("Cross-site request rejected", 403);
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0]!.trim();
  if (!(await rateLimit(`${name}:${sha256Hex(ip).slice(0, 24)}`, 15, 900))) return fail("Too many attempts. Wait 15 minutes.", 429);
  try {
    const r = await fn(await req.json().catch(() => null)), s = await createSession(r.userId), res = NextResponse.json({ ok: true, to: r.to });
    res.cookies.set(SESSION_COOKIE, s.token, cookieOptions(s.expires));
    if (r.workspaceId) res.cookies.set(WORKSPACE_COOKIE, r.workspaceId, cookieOptions(new Date(Date.now() + 365 * 864e5)));
    return res;
  } catch (e) {
    if (e instanceof AppError) return fail(e.message, e.status, e.code);
    if (e instanceof ZodError) return fail(e.issues[0]!.message, 422);
    log("error", `${name} failed`, { err: (e as Error).message });
    return fail("Something went wrong on our side. Try again.", 500);
  }
}
