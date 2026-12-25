import { NextResponse } from "next/server";
import { z } from "zod";
import { authed, body } from "@/lib/api";
import { requireWorkspace } from "@/lib/workspace";
import { WORKSPACE_COOKIE, cookieOptions } from "@/lib/auth";

export const POST = authed(async ({ req, user }) => {
  const { workspaceId } = await body(req, z.object({ workspaceId: z.string() }));
  const ws = await requireWorkspace(user.id, workspaceId, undefined, true);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(WORKSPACE_COOKIE, ws.id, cookieOptions(new Date(Date.now() + 365 * 864e5)));
  return res;
});
