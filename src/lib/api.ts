import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";
import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { AppError } from "./errors";
import { SESSION_COOKIE, sessionFromToken, type SessionUser } from "./auth";
import { env } from "./env";
import { isAppHost, unavailable } from "./domain-routing";
import { log } from "./log";
import { safeEqual } from "./crypto";
import { q1 } from "./db";
import { remember } from "@/ops/errors";
import { assertPlan } from "@/domain/plans";
import { once } from "./once";
import { isOnce } from "./once-paths";
import { atLeast, INSTALLATION, needed, PERSONAL, ROLE_INFO, usesOp, type Role } from "./roles";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Ctx<P> = { req: NextRequest; user: SessionUser; params: P; requestId: string };

export function json(data: unknown, status = 200, requestId?: string) {
  return NextResponse.json(data, { status, headers: requestId ? { "x-request-id": requestId } : undefined });
}

function errorResponse(e: unknown, requestId: string, at?: string) {
  if (e instanceof AppError) return json({ error: { code: e.code, message: e.message, requestId } }, e.status, requestId);
  if (e instanceof ZodError)
    return json(
      { error: { code: "VALIDATION_ERROR", message: e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "), requestId } },
      422,
      requestId,
    );
  log("error", "unhandled api error", { requestId, err: (e as Error)?.message });
  void remember(at ?? "api", e);
  return json({ error: { code: "INTERNAL_ERROR", message: "Unexpected error. Check server logs with the request ID.", requestId } }, 500, requestId);
}

/** CSRF: state-changing requests must carry the session's CSRF token and a same-origin Origin header. */
function checkCsrf(req: NextRequest, user: SessionUser) {
  const origin = req.headers.get("origin");
  const allowed = new URL(env().APP_BASE_URL).origin;
  const selfOrigin = req.nextUrl.origin;
  if (origin && origin !== allowed && origin !== selfOrigin) throw new AppError("CSRF_REJECTED", "Cross-site request rejected", 403);
  const token = req.headers.get("x-csrf-token") ?? "";
  if (!token || !safeEqual(token, user.csrfToken)) throw new AppError("CSRF_REJECTED", "Missing or invalid CSRF token", 403);
}

/** The single role gate for state-changing requests (rules in roles.ts). */
async function checkRole(req: NextRequest, user: SessionUser, params: Record<string, string>) {
  const path = req.nextUrl.pathname.replace(/\/+$/, "");
  if (PERSONAL.some((r) => r.test(path))) return;
  if (INSTALLATION.some((r) => r.test(path))) {
    if (user.role !== "owner") throw new AppError("FORBIDDEN_ROLE", "Only the owner of this installation can do this", 403);
    return;
  }
  // The brand comes from the header, except for routes about a brand itself.
  const workspaceId = /^\/api\/workspaces\//.test(path) ? params.id : req.headers.get("x-workspace-id");
  const m = workspaceId && /^[0-9a-f-]{36}$/i.test(workspaceId) ? await q1<{ role: Role }>(`SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2`, [workspaceId, user.id]) : null;
  if (!m) throw new AppError("NOT_FOUND", "Workspace not found", 404);
  const readOp = async () => (/json/.test(req.headers.get("content-type") ?? "") ? ((await req.clone().json().catch(() => null)) as { op?: unknown } | null)?.op : undefined), op = usesOp(path) ? await readOp() : undefined;
  const need = needed(path, req.method, op);
  if (!atLeast(m.role, need)) throw new AppError("FORBIDDEN_ROLE", `Your role (${ROLE_INFO[m.role].label}) cannot do this. Ask a ${ROLE_INFO[need].label}.`, 403);
  await assertPlan(workspaceId!, path, req.method, readOp);
}

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  return sessionFromToken(jar.get(SESSION_COOKIE)?.value);
}

/** Wraps an authenticated route handler with auth, CSRF, error mapping and request IDs. */
export function authed<P = Record<string, string>>(fn: (ctx: Ctx<P>) => Promise<Response | unknown>) {
  return async (req: NextRequest, routeCtx: { params: Promise<P> }) => {
    const requestId = randomUUID();
    // Second check behind the proxy, and the only one for uploads, which skip it.
    if (!isAppHost(req.headers.get("host"))) return unavailable(404);
    try {
      const user = await currentUser();
      if (!user) throw new AppError("UNAUTHENTICATED", "Sign in required", 401);
      const params = (await routeCtx.params) ?? ({} as P);
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) { checkCsrf(req, user); await checkRole(req, user, params as Record<string, string>); }
      const key = req.headers.get("x-action-key"), ws = req.headers.get("x-workspace-id"), run = async () => fn({ req, user, params, requestId });
      const out = key && ws && req.method === "POST" && isOnce(req.nextUrl.pathname) && UUID.test(key) ? await once(user.id, ws, key, req.nextUrl.pathname, run) : await run();
      if (out instanceof Response) {
        out.headers.set("x-request-id", requestId);
        return out;
      }
      return json(out ?? { ok: true }, 200, requestId);
    } catch (e) {
      return errorResponse(e, requestId, `${req.method} ${req.nextUrl.pathname}`);
    }
  };
}

export async function body<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 256 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large", 413);
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError("BAD_JSON", "Request body must be JSON", 400);
  }
  return schema.parse(raw);
}

import { requireWorkspace } from "./workspace";

/** Resolves the active workspace from the x-workspace-id header, verifying membership server-side. */
export async function wsOf(req: NextRequest, user: SessionUser) {
  return requireWorkspace(user.id, req.headers.get("x-workspace-id"));
}

import { rateLimit } from "./auth";

/** Per-user fixed-window limit for expensive or outward-facing actions. */
export async function limit(user: SessionUser, action: string, max: number, windowSec: number) {
  if (!(await rateLimit(`u:${user.id}:${action}`, max, windowSec)))
    throw new AppError("RATE_LIMITED", `Too many ${action} requests. Please wait a few minutes.`, 429);
}
