import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

/**
 * Hosting costs the installation money, so every brand has limits. New websites and uploads are refused at the limit.
 * Bandwidth is monthly: at 100% images stop, at 200% pages pause, and both return at the start of the next month (UTC).
 * Image bytes are measured. Page bytes are an estimate, because the server cannot see compression or browser caches.
 */
export const PAGE_BYTES = 250_000;
const MB = 1048576;
export type Limits = { sites: number; storageMb: number; bandwidthMb: number; custom: boolean };
export async function limits(workspaceId: string): Promise<Limits> {
  const e = env(), r = await q1<{ max_sites: number | null; storage_mb: number | null; bandwidth_mb: number | null }>(`SELECT * FROM hosting_limits WHERE workspace_id=$1`, [workspaceId]);
  // What the installation owner set for this brand comes first, then its plan, then the usual limit.
  const p = r?.max_sites != null && r.storage_mb != null ? null : await (await import("./plans")).planOf(workspaceId);
  return { sites: r?.max_sites ?? p?.now.limits.sites ?? e.HOSTING_MAX_SITES, storageMb: r?.storage_mb ?? p?.now.limits.storageMb ?? e.HOSTING_STORAGE_MB, bandwidthMb: r?.bandwidth_mb ?? e.HOSTING_BANDWIDTH_MB, custom: Boolean(r) };
}
export async function usage(workspaceId: string) {
  const r = (await q1<{ sites: number; storage: string; bytes: string; views: string }>(`SELECT (SELECT count(*)::int FROM sites WHERE workspace_id=$1) sites, (SELECT COALESCE(sum(byte_size),0)::text FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL) storage,
      COALESCE((SELECT bytes FROM hosting_usage WHERE workspace_id=$1 AND month=date_trunc('month', now() AT TIME ZONE 'UTC')::date),0)::text bytes, COALESCE((SELECT views FROM hosting_usage WHERE workspace_id=$1 AND month=date_trunc('month', now() AT TIME ZONE 'UTC')::date),0)::text views`, [workspaceId]))!;
  return { sites: r.sites, storageMb: Number(r.storage) / MB, bandwidthMb: Number(r.bytes) / MB, views: Number(r.views) };
}
export async function assertCanAddSite(workspaceId: string) {
  const [l, u] = [await limits(workspaceId), await usage(workspaceId)];
  if (u.sites >= l.sites) throw new AppError("SITE_LIMIT", `This brand can have ${l.sites} website${l.sites === 1 ? "" : "s"}. Ask the owner of this Torch installation to raise the limit.`, 403);
}
export async function assertCanStore(workspaceId: string, bytes: number) {
  const [l, u] = [await limits(workspaceId), await usage(workspaceId)];
  if (u.storageMb + bytes / MB > l.storageMb) throw new AppError("STORAGE_FULL", `Storage is full (${Math.round(u.storageMb)} of ${l.storageMb} MB). Delete files you no longer need, or ask the owner of this Torch installation for more.`, 413);
}

const seen = new Map<string, { at: number; share: number }>();
export const clearHostingCache = () => seen.clear();
/** May this brand still serve? Checked on every public request, so the answer is kept for 30 seconds. */
export async function mayServe(workspaceId: string, what: "image" | "page") {
  let s = seen.get(workspaceId);
  if (!s || Date.now() - s.at > 30_000) {
    const [l, u] = [await limits(workspaceId), await usage(workspaceId)];
    s = { at: Date.now(), share: l.bandwidthMb > 0 ? u.bandwidthMb / l.bandwidthMb : Infinity };
    if (seen.size > 5000) seen.clear();
    seen.set(workspaceId, s);
  }
  return s.share < (what === "image" ? 1 : 2);
}
export const addBytes = (workspaceId: string, bytes: number, views = 0) => q(`INSERT INTO hosting_usage(workspace_id, month, bytes, views) VALUES ($1, date_trunc('month', now() AT TIME ZONE 'UTC')::date, $2, $3) ON CONFLICT (workspace_id, month) DO UPDATE SET bytes=hosting_usage.bytes+EXCLUDED.bytes, views=hosting_usage.views+EXCLUDED.views`, [workspaceId, Math.round(bytes), views]);

export const LimitInput = z.object({ workspaceId: z.string().uuid(), sites: z.number().int().min(0).max(1000).nullable(), storageMb: z.number().int().min(0).max(10_000_000).nullable(), bandwidthMb: z.number().int().min(0).max(100_000_000).nullable() }).strict();
/** Only the owner of the installation pays for hosting, so only they change limits. */
export async function setLimits(userId: string, raw: unknown) {
  const b = LimitInput.parse(raw);
  await q(`INSERT INTO hosting_limits(workspace_id, max_sites, storage_mb, bandwidth_mb, updated_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (workspace_id) DO UPDATE SET max_sites=$2, storage_mb=$3, bandwidth_mb=$4, updated_by=$5, updated_at=now()`, [b.workspaceId, b.sites, b.storageMb, b.bandwidthMb, userId]);
  clearHostingCache();
  await audit({ workspaceId: b.workspaceId, actor: `user:${userId}`, action: "hosting.limits", entityType: "workspace", entityId: b.workspaceId, metadata: { sites: b.sites, storageMb: b.storageMb, bandwidthMb: b.bandwidthMb } });
}
/** Hourly: warns once at 80%, 100% and 200% of the month's bandwidth. */
export async function hostingTick() {
  const rows = await q<{ workspace_id: string; warned: number; bytes: string }>(`SELECT workspace_id, warned, bytes::text FROM hosting_usage WHERE month=date_trunc('month', now() AT TIME ZONE 'UTC')::date`);
  let warned = 0;
  for (const r of rows) {
    const l = await limits(r.workspace_id), pct = l.bandwidthMb > 0 ? (Number(r.bytes) / MB / l.bandwidthMb) * 100 : 200;
    const level = pct >= 200 ? 200 : pct >= 100 ? 100 : pct >= 80 ? 80 : 0;
    if (level <= r.warned) continue;
    await q(`UPDATE hosting_usage SET warned=$2 WHERE workspace_id=$1 AND month=date_trunc('month', now() AT TIME ZONE 'UTC')::date`, [r.workspace_id, level]);
    await notify({ workspaceId: r.workspace_id, severity: level >= 100 ? "danger" : "warning", kind: "hosting_limit", message: level === 80 ? "Your websites have used 80% of this month's bandwidth." : level === 100 ? "This month's website bandwidth is used up. Images are hidden until next month or until the limit is raised." : "Your websites are paused until next month: they used twice this month's bandwidth." });
    warned++;
  }
  return { warned };
}
