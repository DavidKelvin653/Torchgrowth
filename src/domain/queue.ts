import type { Queryable } from "@/lib/db";
import { q } from "@/lib/db";

/**
 * Transactional enqueue via graphile-worker's SQL API: the job is committed atomically with
 * the state change that requires it (no lost or orphaned jobs). job_key dedupes: re-scheduling
 * the same post replaces the pending job instead of adding a second one.
 */
export async function enqueue(
  c: Queryable,
  task: string,
  payload: Record<string, unknown>,
  opts: { runAt?: Date; jobKey?: string; maxAttempts?: number } = {},
) {
  await q(
    `SELECT graphile_worker.add_job($1, $2::json, run_at => $3, max_attempts => $4, job_key => $5, job_key_mode => 'replace')`,
    [task, JSON.stringify(payload), opts.runAt ?? null, opts.maxAttempts ?? 1, opts.jobKey ?? null],
    c,
  );
}

export async function removeJob(c: Queryable, jobKey: string) {
  await q(`SELECT graphile_worker.remove_job($1)`, [jobKey], c);
}
