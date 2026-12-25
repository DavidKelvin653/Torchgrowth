import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { q1 } from "@/lib/db";
import { cookieOptions, createSession, rateLimit, SESSION_COOKIE, verifyPassword } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { landing } from "@/domain/signup";

const Body = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(500) });

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(env().APP_BASE_URL).origin && origin !== req.nextUrl.origin)
    return NextResponse.json({ error: { code: "CSRF_REJECTED", message: "Cross-site request rejected" } }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Enter email and password" } }, { status: 422 });
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0]!.trim();
  const email = parsed.data.email.toLowerCase();
  if (!(await rateLimit(`login:ip:${ip}`, 20, 900)) || !(await rateLimit(`login:email:${email}`, 8, 900)))
    return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Too many attempts. Wait 15 minutes." } }, { status: 429 });
  const user = await q1<{ id: string; password_hash: string; disabled_at: Date | null }>(`SELECT id, password_hash, disabled_at FROM users WHERE email=$1`, [email]);
  // Verify against a dummy hash when the user is unknown to keep timing similar.
  const ok = await verifyPassword(user?.password_hash ?? "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Q3lmTmNEb0V0dk0xbWZ4Y3BpUnNEZz09", parsed.data.password);
  if (!user || !ok || user.disabled_at) {
    await audit({ actor: "anonymous", action: "auth.login_failed", metadata: { ip } });
    return NextResponse.json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect" } }, { status: 401 });
  }
  const s = await createSession(user.id);
  await audit({ actor: `user:${user.id}`, action: "auth.login", metadata: { ip } });
  const res = NextResponse.json({ ok: true, to: await landing(user.id) });
  res.cookies.set(SESSION_COOKIE, s.token, cookieOptions(s.expires));
  return res;
}
