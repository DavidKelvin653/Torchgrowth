import { hash, verify } from "@node-rs/argon2";
import { q, q1 } from "./db";
import { randomToken, sha256Hex } from "./crypto";
import { env } from "./env";

export const SESSION_COOKIE = "tg_session";
export const WORKSPACE_COOKIE = "tg_ws";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;

export type SessionUser = { id: string; email: string; role: "owner" | "member"; csrfToken: string; sessionHash: string };

export async function hashPassword(pw: string) {
  if (pw.length < 12) throw new Error("Password must be at least 12 characters");
  return hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(hashStr: string, pw: string) {
  try {
    return await verify(hashStr, pw);
  } catch {
    return false;
  }
}

export async function createSession(userId: string): Promise<{ token: string; expires: Date }> {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_TTL_MS);
  await q(`INSERT INTO sessions(id_hash, user_id, csrf_token, expires_at) VALUES ($1,$2,$3,$4)`, [
    sha256Hex(token + env().SESSION_SECRET),
    userId,
    randomToken(24),
    expires,
  ]);
  return { token, expires };
}

export async function sessionFromToken(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token || token.length > 200) return null;
  const idHash = sha256Hex(token + env().SESSION_SECRET);
  const row = await q1<{ id: string; email: string; role: "owner" | "member"; csrf_token: string }>(
    `UPDATE sessions s SET last_seen_at = now()
       FROM users u
      WHERE s.id_hash = $1 AND s.user_id = u.id AND s.expires_at > now() AND u.disabled_at IS NULL
      RETURNING u.id, u.email, u.role, s.csrf_token`,
    [idHash],
  );
  return row ? { id: row.id, email: row.email, role: row.role, csrfToken: row.csrf_token, sessionHash: idHash } : null;
}

export async function destroySession(sessionHash: string) {
  await q(`DELETE FROM sessions WHERE id_hash = $1`, [sessionHash]);
}

/** Fixed-window rate limiter persisted in Postgres (works across app restarts). */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<boolean> {
  const row = await q1<{ count: number }>(
    `INSERT INTO rate_limits(key, count, window_start) VALUES ($1, 1, now())
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < now() - make_interval(secs => $2) THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start < now() - make_interval(secs => $2) THEN now() ELSE rate_limits.window_start END
     RETURNING count`,
    [key, windowSec],
  );
  return (row?.count ?? 0) <= limit;
}

export function cookieOptions(expires?: Date) {
  return {
    httpOnly: true,
    // Lax so the session survives the top-level GET redirect back from LinkedIn OAuth.
    sameSite: "lax" as const,
    secure: env().APP_BASE_URL.startsWith("https://"),
    path: "/",
    ...(expires ? { expires } : {}),
  };
}
