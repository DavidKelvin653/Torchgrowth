import { q, q1, type Queryable, pool } from "./db";
import { AppError, notFound } from "./errors";
import type { Role } from "./roles";

export type Workspace = {
  id: string;
  name: string;
  timezone: string;
  brand_settings: Record<string, unknown>;
  daily_post_cap: number;
  status: string;
  role: Role;
};

/** Returns the workspace only if the user is a member. Throws 404 otherwise (no existence leak). */
export async function requireWorkspace(userId: string, workspaceId: string | null | undefined, c: Queryable = pool(), staff = false): Promise<Workspace> {
  if (!workspaceId || !/^[0-9a-f-]{36}$/i.test(workspaceId)) throw notFound("Workspace");
  const ws = await q1<Workspace>(
    `SELECT w.id, w.name, w.timezone, w.brand_settings, w.daily_post_cap, w.status, m.role
       FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
      WHERE w.id = $1 AND m.user_id = $2 AND w.status = 'ACTIVE'`,
    [workspaceId, userId],
    c,
  );
  if (!ws) throw notFound("Workspace");
  // Closed by default: a new route or page is out of reach for this role until it is made safe for it.
  if (ws.role === "staff" && !staff) throw new AppError("FORBIDDEN_ROLE", "You can only open your own customers", 403);
  return ws;
}

export async function listWorkspaces(userId: string): Promise<Workspace[]> {
  return q<Workspace>(
    `SELECT w.id, w.name, w.timezone, w.brand_settings, w.daily_post_cap, w.status, m.role
       FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
      WHERE m.user_id = $1 AND w.status = 'ACTIVE' ORDER BY w.created_at`,
    [userId],
  );
}

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}
