import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/api";
import { completeLinkedInConnect } from "@/domain/connections";
import { AppError } from "@/lib/errors";
import { env } from "@/lib/env";
import { log } from "@/lib/log";

// GET callback from LinkedIn. The OAuth code is never logged. State is validated and consumed server-side.
export async function GET(req: NextRequest) {
  const base = env().APP_BASE_URL;
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/connections", base));
  const sp = req.nextUrl.searchParams;
  try {
    const r = await completeLinkedInConnect(user.id, { state: sp.get("state"), code: sp.get("code"), error: sp.get("error") });
    const res = NextResponse.redirect(new URL(`/connections?result=${r.outcome}&id=${r.connectionId}`, base));
    res.cookies.set("tg_ws", r.workspaceId, { httpOnly: true, sameSite: "lax", secure: base.startsWith("https://"), path: "/" });
    return res;
  } catch (e) {
    const code = e instanceof AppError ? e.code : "OAUTH_FAILED";
    log("warn", "linkedin callback failed", { code });
    return NextResponse.redirect(new URL(`/connections?error=${encodeURIComponent(code)}`, base));
  }
}
