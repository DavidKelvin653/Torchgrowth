import { NextResponse } from "next/server";
import { IANAZone } from "luxon";
import { z } from "zod";
import { authed, body } from "@/lib/api";
import { tx, q1, q } from "@/lib/db";
import { listWorkspaces } from "@/lib/workspace";
import { audit } from "@/lib/audit";
import { WORKSPACE_COOKIE, cookieOptions } from "@/lib/auth";

export const GET = authed(async ({ user }) => ({ workspaces: (await listWorkspaces(user.id)).map((w) => (w.role === "staff" ? { id: w.id, name: w.name, timezone: w.timezone, role: w.role } : w)) }));

const Create = z.object({ name: z.string().trim().min(1).max(120), timezone: z.string().refine((t) => IANAZone.isValidZone(t), "Unknown timezone") });

export const POST = authed(async ({ req, user }) => {
  const b = await body(req, Create);
  const ws = await tx(async (c) => {
    const w = await q1<{ id: string }>(`INSERT INTO workspaces(owner_id, name, timezone) VALUES ($1,$2,$3) RETURNING id`, [user.id, b.name, b.timezone], c);
    await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [w!.id, user.id], c);
    await audit({ workspaceId: w!.id, actor: `user:${user.id}`, action: "workspace.create", entityType: "workspace", entityId: w!.id }, c);
    return w!;
  });
  const res = NextResponse.json({ workspace: ws });
  res.cookies.set(WORKSPACE_COOKIE, ws.id, cookieOptions(new Date(Date.now() + 365 * 864e5)));
  return res;
});
