import { q, q1, tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { audit, notify } from "@/lib/audit";
import { log } from "@/lib/log";
import { enqueue } from "../queue";
import { BOTS } from "./registry";
import { BOT_KEYS, type BotKey, type Finding } from "./types";

export type BotRow = {
  workspace_id: string; bot: BotKey; enabled: boolean; interval_minutes: number; daily_run_limit: number; config: Record<string, unknown>; state: Record<string, unknown>;
  next_run_at: Date | null; last_run_at: Date | null; last_status: string | null; last_summary: string | null; consecutive_failures: number; backoff_until: Date | null;
};

/** Creates the bot rows for a workspace (all disabled by default: the owner opts in per bot). */
export async function ensureBots(workspaceId: string) {
  for (const key of BOT_KEYS) {
    const d = BOTS[key];
    await q(`INSERT INTO bots(workspace_id, bot, interval_minutes, daily_run_limit) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [workspaceId, key, d.defaultIntervalMinutes, d.defaultDailyRunLimit]);
  }
}

export async function listBots(workspaceId: string) {
  await ensureBots(workspaceId);
  return q<BotRow>(`SELECT * FROM bots WHERE workspace_id=$1 ORDER BY array_position($2::text[], bot)`, [workspaceId, [...BOT_KEYS]]);
}

export async function updateBot(workspaceId: string, key: BotKey, userId: string, patch: { enabled?: boolean; intervalMinutes?: number; dailyRunLimit?: number; config?: Record<string, unknown> }) {
  await ensureBots(workspaceId);
  const r = await q1(
    `UPDATE bots SET enabled=COALESCE($3,enabled), interval_minutes=COALESCE($4,interval_minutes), daily_run_limit=COALESCE($5,daily_run_limit),
        config=CASE WHEN $6::jsonb IS NULL THEN config ELSE $6::jsonb END,
        next_run_at=CASE WHEN $3 IS TRUE AND NOT enabled THEN now() ELSE next_run_at END,
        consecutive_failures=CASE WHEN $3 IS TRUE THEN 0 ELSE consecutive_failures END, backoff_until=CASE WHEN $3 IS TRUE THEN NULL ELSE backoff_until END, updated_at=now()
      WHERE workspace_id=$1 AND bot=$2 RETURNING bot`,
    [workspaceId, key, patch.enabled ?? null, patch.intervalMinutes ?? null, patch.dailyRunLimit ?? null, patch.config ? JSON.stringify(patch.config) : null],
  );
  if (!r) throw new AppError("NOT_FOUND", "Bot not found", 404);
  await audit({ workspaceId, actor: `user:${userId}`, action: "bot.update", entityType: "bot", entityId: key, metadata: { fields: Object.keys(patch) } });
}

/** Every few minutes: claim due bots (skip-locked) and enqueue one durable run each. */
export async function dispatchDueBots(now = new Date()) {
  const due = await tx(async (c) => {
    const rows = await q<{ workspace_id: string; bot: BotKey }>(
      `SELECT workspace_id, bot FROM bots WHERE enabled AND COALESCE(next_run_at, '-infinity') <= $1 AND COALESCE(backoff_until, '-infinity') <= $1
        ORDER BY next_run_at NULLS FIRST LIMIT 50 FOR UPDATE SKIP LOCKED`, [now], c);
    for (const r of rows) {
      await q(`UPDATE bots SET next_run_at = $3::timestamptz + make_interval(mins => interval_minutes) WHERE workspace_id=$1 AND bot=$2`, [r.workspace_id, r.bot, now], c);
      await enqueue(c, "bot_run", { workspaceId: r.workspace_id, bot: r.bot }, { jobKey: `bot:${r.workspace_id}:${r.bot}` });
    }
    return rows;
  });
  return due.length;
}

async function saveFindings(workspaceId: string, bot: BotKey, findings: Finding[]) {
  for (const f of findings) {
    await q(
      `INSERT INTO bot_findings(workspace_id, bot, kind, severity, title, detail, data, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (workspace_id, dedupe_key) DO UPDATE SET severity=EXCLUDED.severity, title=EXCLUDED.title, detail=EXCLUDED.detail, data=EXCLUDED.data, updated_at=now(),
         status=CASE WHEN bot_findings.status='done' THEN 'open' ELSE bot_findings.status END`,
      [workspaceId, bot, f.kind, f.severity, f.title.slice(0, 300), (f.detail ?? "").slice(0, 2000), JSON.stringify(f.data ?? {}), `${bot}:${f.dedupeKey}`.slice(0, 300)],
    );
  }
}

/**
 * Executes one bot run with persistent state, a run log, a daily run cap and exponential backoff.
 * Bots never publish, spend, change authorizations or engage on platforms.
 */
export async function runBot(workspaceId: string, key: BotKey, opts: { now?: Date; manual?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const def = BOTS[key];
  const load = () => q1<BotRow & { tz: string }>(`SELECT b.*, w.timezone AS tz FROM bots b JOIN workspaces w ON w.id=b.workspace_id WHERE b.workspace_id=$1 AND b.bot=$2`, [workspaceId, key]);
  let row = await load();
  if (!row) {
    await ensureBots(workspaceId);
    row = await load();
  }
  if (!row) throw new AppError("NOT_FOUND", "Bot not found", 404);
  if (!row.enabled && !opts.manual) return { status: "skipped" as const, summary: "disabled" };
  const today = await q1<{ n: number }>(`SELECT count(*)::int n FROM bot_runs WHERE workspace_id=$1 AND bot=$2 AND started_at > $3::timestamptz - interval '1 day' AND status <> 'skipped'`, [workspaceId, key, now]);
  if ((today?.n ?? 0) >= row.daily_run_limit) {
    await q(`INSERT INTO bot_runs(workspace_id, bot, status, summary, finished_at) VALUES ($1,$2,'skipped',$3, now())`, [workspaceId, key, `Daily run limit (${row.daily_run_limit}) reached`]);
    return { status: "skipped" as const, summary: "daily run limit reached" };
  }
  const avail = await def.availability(workspaceId);
  if (avail.status !== "ready") {
    await q(`INSERT INTO bot_runs(workspace_id, bot, status, summary, finished_at) VALUES ($1,$2,'skipped',$3, now())`, [workspaceId, key, avail.detail]);
    await q(`UPDATE bots SET last_run_at=now(), last_status=$3, last_summary=$4 WHERE workspace_id=$1 AND bot=$2`, [workspaceId, key, avail.status, avail.detail]);
    return { status: "skipped" as const, summary: avail.detail };
  }
  const run = await q1<{ id: string }>(`INSERT INTO bot_runs(workspace_id, bot, status) VALUES ($1,$2,'running') RETURNING id`, [workspaceId, key]);
  let units = 0;
  try {
    const res = await def.run({ workspaceId, tz: row.tz, now, config: row.config, state: row.state, useUnits: (n) => { units += n; } });
    await saveFindings(workspaceId, key, res.findings);
    await tx(async (c) => {
      await q(`UPDATE bot_runs SET status=$2, summary=$3, findings=$4, units_used=$5, finished_at=now() WHERE id=$1`, [run!.id, res.skipped ? "skipped" : "ok", res.summary.slice(0, 1000), res.findings.length, units], c);
      await q(`UPDATE bots SET state=$3, last_run_at=now(), last_status='ok', last_summary=$4, consecutive_failures=0, backoff_until=NULL WHERE workspace_id=$1 AND bot=$2`,
        [workspaceId, key, JSON.stringify(res.state ?? row.state), res.summary.slice(0, 500)], c);
    });
    return { status: "ok" as const, summary: res.summary, findings: res.findings.length };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 500);
    const failures = row.consecutive_failures + 1;
    const backoffMin = Math.min(360, 5 * 2 ** Math.min(failures, 7));
    await q(`UPDATE bot_runs SET status='error', error=$2, units_used=$3, finished_at=now() WHERE id=$1`, [run!.id, msg, units]);
    await q(`UPDATE bots SET last_run_at=now(), last_status='error', last_summary=$3, consecutive_failures=$4, backoff_until=now() + make_interval(mins => $5) WHERE workspace_id=$1 AND bot=$2`,
      [workspaceId, key, msg, failures, backoffMin]);
    if (failures === 3) await notify({ workspaceId, severity: "warning", kind: "bot_failing", message: `${def.name} failed 3 times in a row: ${msg}. It will keep retrying with longer pauses.` });
    log("warn", "bot run failed", { workspaceId, bot: key, failures, err: msg });
    return { status: "error" as const, summary: msg };
  }
}

export async function listFindings(workspaceId: string, opts: { bot?: string; kinds?: string[]; status?: string; limit?: number } = {}) {
  return q<{ id: string; bot: string; kind: string; severity: string; title: string; detail: string; data: Record<string, unknown>; status: string; created_at: Date; updated_at: Date }>(
    `SELECT id, bot, kind, severity, title, detail, data, status, created_at, updated_at FROM bot_findings
      WHERE workspace_id=$1 AND ($2::text IS NULL OR bot=$2) AND ($3::text[] IS NULL OR kind = ANY($3)) AND status = COALESCE($4, 'open')
      ORDER BY CASE severity WHEN 'danger' THEN 0 WHEN 'warning' THEN 1 WHEN 'opportunity' THEN 2 ELSE 3 END, updated_at DESC LIMIT $5`,
    [workspaceId, opts.bot ?? null, opts.kinds ?? null, opts.status ?? null, opts.limit ?? 100],
  );
}

export async function setFindingStatus(workspaceId: string, id: string, status: "dismissed" | "done" | "open") {
  const r = await q1(`UPDATE bot_findings SET status=$3, updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id, status]);
  if (!r) throw new AppError("NOT_FOUND", "Finding not found", 404);
}
