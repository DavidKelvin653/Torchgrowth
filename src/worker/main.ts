import os from "node:os";
import { run, parseCrontab } from "graphile-worker";
import { env } from "@/lib/env";
import { pool, q, closePool } from "@/lib/db";
import { migrate } from "@/lib/migrate";
import { log } from "@/lib/log";
import { crontab, taskList } from "./tasks";
import { remember } from "@/ops/errors";

const VERSION = process.env.APP_VERSION ?? "0.1.0";
const HEARTBEAT_MS = 30_000;

async function main() {
  const e = env(); // validates configuration; refuses insecure production config
  log("info", "worker starting", { node: process.version, env: e.NODE_ENV, liveProvider: !e.ALLOW_MOCK_PROVIDER ? "linkedin" : "linkedin+mock" });
  await migrate();
  const workerId = `${os.hostname()}:${process.pid}`;
  const startedAt = new Date();
  const beat = async (health: Record<string, unknown> = {}) => {
    const lag = await q<{ lag: number | null; due: number }>(
      `SELECT EXTRACT(EPOCH FROM (now() - min(run_at)))::int AS lag, count(*)::int AS due FROM graphile_worker.jobs WHERE run_at <= now() AND locked_at IS NULL AND attempts < max_attempts`,
    ).catch(() => [{ lag: null, due: 0 }]);
    await q(
      `INSERT INTO worker_heartbeats(worker_id, started_at, last_seen_at, version, health) VALUES ($1,$2,now(),$3,$4)
       ON CONFLICT (worker_id) DO UPDATE SET last_seen_at=now(), version=EXCLUDED.version, health=EXCLUDED.health`,
      [workerId, startedAt, VERSION, JSON.stringify({ queueLagSec: lag[0]?.lag ?? 0, dueJobs: lag[0]?.due ?? 0, ...health })],
    );
  };
  await beat({ state: "starting" });
  // Self-healing: if the database is unreachable for ~2.5 minutes, exit non-zero so the supervisor
  // (Docker restart policy / systemd) restarts the worker with fresh connections. Pending jobs are durable.
  let consecutiveFailures = 0;
  const timer = setInterval(() => {
    beat({ state: "running" })
      .then(() => { consecutiveFailures = 0; })
      .catch((err) => {
        consecutiveFailures++;
        log("error", "heartbeat failed", { err: err.message, consecutiveFailures });
        if (consecutiveFailures >= 5) { log("error", "database unreachable; exiting for supervisor restart"); process.exit(75); }
      });
  }, HEARTBEAT_MS);

  const runner = await run({
    pgPool: pool(),
    concurrency: e.WORKER_CONCURRENCY,
    noHandleSignals: true,
    pollInterval: 2000,
    taskList,
    parsedCronItems: parseCrontab(crontab),
  });
  // "work" gave up and is told at once. "job" will be tried again, so it is told only if it keeps failing.
  runner.events.on("job:error", ({ job, error }) => void remember(`${job.attempts >= job.max_attempts ? "work" : "job"} ${job.task_identifier}`, error));
  await beat({ state: "running" });
  log("info", "worker running", { workerId, concurrency: e.WORKER_CONCURRENCY });

  let stopping = false;
  const shutdown = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    log("info", "worker shutting down", { sig });
    clearInterval(timer);
    // Lets in-flight jobs finish; a send interrupted by a hard kill is reconciled on next start.
    await runner.stop().catch(() => undefined);
    await q(`UPDATE worker_heartbeats SET health = health || '{"state":"stopped"}'::jsonb WHERE worker_id=$1`, [workerId]).catch(() => undefined);
    await closePool();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  await runner.promise;
}

main().catch((err) => {
  log("error", "worker failed to start", { err: (err as Error).message });
  process.exit(1);
});
