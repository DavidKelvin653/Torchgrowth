import fs from "node:fs";
import path from "node:path";
import { q } from "@/lib/db";
import { log } from "@/lib/log";
import { assetRoot } from "@/media/storage";
import { getProvider } from "@/providers/registry";
import type { PublishingProvider } from "@/providers/types";
import { authForHealthCheck, markReauth } from "./connections";

/**
 * Daily health probe of every active real connection (an authenticated identity call). Catches revoked
 * or expired tokens before a scheduled send fails. Network problems are recorded, not treated as revocation.
 */
export async function checkConnections(deps: { provider?: (name: string) => PublishingProvider; onlyId?: string; workspaceId?: string } = {}) {
  const providerFor = deps.provider ?? getProvider;
  const rows = await q<{ id: string; workspace_id: string; author_urn: string; provider: string }>(
    `SELECT id, workspace_id, author_urn, provider FROM social_connections
      WHERE status='ACTIVE' AND ($1::uuid IS NULL OR id=$1) AND ($2::uuid IS NULL OR workspace_id=$2)`,
    [deps.onlyId ?? null, deps.workspaceId ?? null],
  );
  const results: { id: string; ok: boolean | null; detail: string }[] = [];
  for (const r of rows) {
    let ok: boolean | null = null;
    let detail: string;
    try {
      const { auth, provider } = await authForHealthCheck(r.workspace_id, r.id, r.author_urn);
      const prov = providerFor(provider);
      if (!prov.checkConnection) {
        detail = prov.getCapabilities().isMock ? "Mock connection: nothing to check" : "Provider has no health check";
      } else {
        const res = await prov.checkConnection(auth);
        ok = res.ok;
        detail = res.detail;
        if (!res.ok) await markReauth(r.id, res.detail);
      }
    } catch (e) {
      detail = `Check could not complete: ${(e as Error).message}`.slice(0, 300);
    }
    await q(`UPDATE social_connections SET last_checked_at=now(), last_check_ok=$2, last_check_detail=$3 WHERE id=$1`, [r.id, ok, detail]);
    results.push({ id: r.id, ok, detail });
  }
  return results;
}

/** Removes expired operational records and stale temporary render folders. */
export async function cleanup(now = new Date()) {
  const out = {
    rateLimits: (await q(`DELETE FROM rate_limits WHERE window_start < $1::timestamptz - interval '1 day' RETURNING 1`, [now])).length,
    oauthStates: (await q(`DELETE FROM oauth_states WHERE expires_at < $1::timestamptz - interval '1 day' RETURNING 1`, [now])).length,
    sessions: (await q(`DELETE FROM sessions WHERE expires_at < $1::timestamptz RETURNING 1`, [now])).length,
    actionKeys: (await q(`DELETE FROM action_keys WHERE created_at < $1::timestamptz - interval '1 day' RETURNING 1`, [now])).length,
    tmpDirs: 0,
  };
  const tmp = path.join(assetRoot(), "..", "tmp");
  try {
    for (const d of await fs.promises.readdir(tmp)) {
      const p = path.join(tmp, d);
      const st = await fs.promises.stat(p);
      if (now.getTime() - st.mtimeMs > 864e5) {
        await fs.promises.rm(p, { recursive: true, force: true });
        out.tmpDirs++;
      }
    }
  } catch {
    /* no tmp dir yet */
  }
  return out;
}

/** Jobs that exhausted their attempts (shown to the owner instead of failing silently). */
export async function failedJobs(limit = 20) {
  return q<{ id: string; task_identifier: string; last_error: string | null; attempts: number; run_at: Date }>(
    `SELECT id::text, task_identifier, left(last_error, 300) AS last_error, attempts, run_at FROM graphile_worker.jobs
      WHERE attempts >= max_attempts AND last_error IS NOT NULL ORDER BY run_at DESC LIMIT $1`,
    [limit],
  ).catch((e) => {
    log("warn", "failed job query", { err: (e as Error).message });
    return [];
  });
}
