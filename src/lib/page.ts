import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, WORKSPACE_COOKIE, sessionFromToken } from "./auth";
import { listWorkspaces, type Workspace } from "./workspace";
import { q1 } from "./db";

export async function pageContext(): Promise<{ user: NonNullable<Awaited<ReturnType<typeof sessionFromToken>>>; workspaces: Workspace[]; ws: Workspace | null }> {
  const jar = await cookies();
  const user = await sessionFromToken(jar.get(SESSION_COOKIE)?.value);
  if (!user) redirect("/login");
  const workspaces = await listWorkspaces(user.id);
  const chosen = jar.get(WORKSPACE_COOKIE)?.value;
  const ws = workspaces.find((w) => w.id === chosen) ?? workspaces[0] ?? null;
  return { user, workspaces, ws };
}

export async function requireWs() {
  const ctx = await pageContext();
  if (!ctx.ws) redirect("/settings?setup=1");
  return ctx as typeof ctx & { ws: Workspace };
}

export type WorkerStatus = { state: "online" | "offline" | "never"; lastSeenAt: Date | null; queueLagSec: number; dueJobs: number; version: string | null };

export async function workerStatus(): Promise<WorkerStatus> {
  const r = await q1<{ last_seen_at: Date; health: { queueLagSec?: number; dueJobs?: number; state?: string }; version: string }>(
    `SELECT last_seen_at, health, version FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1`,
  );
  if (!r) return { state: "never", lastSeenAt: null, queueLagSec: 0, dueJobs: 0, version: null };
  const online = Date.now() - r.last_seen_at.getTime() < 2 * 60_000 && r.health.state !== "stopped";
  return { state: online ? "online" : "offline", lastSeenAt: r.last_seen_at, queueLagSec: r.health.queueLagSec ?? 0, dueJobs: r.health.dueJobs ?? 0, version: r.version };
}
