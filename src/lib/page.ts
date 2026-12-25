import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, WORKSPACE_COOKIE, sessionFromToken } from "./auth";
import { listWorkspaces, type Workspace } from "./workspace";
import { q1 } from "./db";

/** Someone who sees only their own customers is sent to that page from every page that does not say `staff`. */
export async function pageContext(o: { staff?: boolean } = {}): Promise<{ user: NonNullable<Awaited<ReturnType<typeof sessionFromToken>>>; workspaces: Workspace[]; ws: Workspace | null }> {
  const jar = await cookies();
  const user = await sessionFromToken(jar.get(SESSION_COOKIE)?.value);
  if (!user) redirect("/login");
  const workspaces = await listWorkspaces(user.id);
  const chosen = jar.get(WORKSPACE_COOKIE)?.value;
  const ws = workspaces.find((w) => w.id === chosen) ?? workspaces[0] ?? null;
  if (ws?.role === "staff" && !o.staff) redirect("/mine");
  return { user, workspaces, ws };
}

export async function requireWs(o: { staff?: boolean } = {}) {
  const ctx = await pageContext(o);
  if (!ctx.ws) redirect("/settings?setup=1");
  return ctx as typeof ctx & { ws: Workspace };
}

export type WorkerStatus = { state: "online" | "offline" | "never"; lastSeenAt: Date | null; startedAt: Date | null; queueLagSec: number; dueJobs: number; version: string | null };

export async function workerStatus(): Promise<WorkerStatus> {
  const r = await q1<{ last_seen_at: Date; started_at: Date; health: { queueLagSec?: number; dueJobs?: number; state?: string }; version: string }>(
    `SELECT last_seen_at, started_at, health, version FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1`,
  );
  if (!r) return { state: "never", lastSeenAt: null, startedAt: null, queueLagSec: 0, dueJobs: 0, version: null };
  const online = Date.now() - r.last_seen_at.getTime() < 2 * 60_000 && r.health.state !== "stopped";
  return { state: online ? "online" : "offline", lastSeenAt: r.last_seen_at, startedAt: r.started_at, queueLagSec: r.health.queueLagSec ?? 0, dueJobs: r.health.dueJobs ?? 0, version: r.version };
}

export function formatUptime(from: Date | null): string {
  if (!from) return "—";
  const m = Math.max(0, Math.floor((Date.now() - from.getTime()) / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`;
}

/** Real setup progress for the sidebar checklist (no marketing claims). */
export async function setupChecklist(workspaceId: string) {
  const { linkedinConfigured, env } = await import("./env");
  const r = await q1<{ conn: number; prod: number; camp: number }>(
    `SELECT (SELECT count(*)::int FROM social_connections WHERE workspace_id=$1 AND status='ACTIVE') conn,
            (SELECT count(*)::int FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND cardinality(approved_facts) > 0) prod,
            (SELECT count(*)::int FROM campaigns WHERE workspace_id=$1 AND status='ACTIVE') camp`, [workspaceId]);
  const w = await workerStatus();
  return [
    { label: "LinkedIn app configured", done: linkedinConfigured(), href: "/connections" },
    { label: "Account connected & confirmed", done: (r?.conn ?? 0) > 0, href: "/connections" },
    { label: "Product with approved facts", done: (r?.prod ?? 0) > 0, href: "/library" },
    { label: "Campaign authorized", done: (r?.camp ?? 0) > 0, href: "/campaigns" },
    { label: "Worker online", done: w.state === "online", href: "/" },
    { label: "Live publishing enabled", done: env().ALLOW_LIVE_PUBLISH, href: "/settings" },
  ];
}
