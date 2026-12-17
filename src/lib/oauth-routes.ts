import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authed, body, currentUser, limit, wsOf } from "./api";
import { env } from "./env";
import { AppError } from "./errors";
import { log } from "./log";
import { completeConnect, startConnect } from "@/domain/connections";

/** Shared start/callback route handlers for every OAuth platform. */
export function oauthStart(platform: string) {
  return authed(async ({ req, user }) => {
    const ws = await wsOf(req, user);
    await limit(user, "connection", 20, 3600);
    const b = await body(req, z.object({ reconnectConnectionId: z.string().uuid().optional() }));
    return { url: await startConnect(platform, user.id, ws.id, b.reconnectConnectionId) };
  });
}

export function oauthCallback(platform: string) {
  return async (req: NextRequest) => {
    const base = env().APP_BASE_URL;
    const user = await currentUser();
    if (!user) return NextResponse.redirect(new URL("/login?next=/connections", base));
    const sp = req.nextUrl.searchParams;
    try {
      const r = await completeConnect(platform, user.id, { state: sp.get("state"), code: sp.get("code"), error: sp.get("error") });
      const res = NextResponse.redirect(new URL(r.outcome === "select_account" ? `/connections/select?id=${r.choiceId}` : `/connections?result=${r.outcome}&id=${r.connectionId}`, base));
      res.cookies.set("tg_ws", r.workspaceId, { httpOnly: true, sameSite: "lax", secure: base.startsWith("https://"), path: "/" });
      return res;
    } catch (e) {
      const code = e instanceof AppError ? e.code : "OAUTH_FAILED";
      log("warn", `${platform} callback failed`, { code });
      return NextResponse.redirect(new URL(`/connections?error=${encodeURIComponent(code)}`, base));
    }
  };
}
