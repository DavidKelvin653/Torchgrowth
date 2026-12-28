import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { notFound } from "@/lib/errors";
import { assetRoot } from "@/media/storage";
import { clear, raise, tellOwner } from "./alerts";
import { newProblems } from "./errors";

/** The parts people notice. Checked every 5 minutes by the worker, so a day has 288 checks. */
export const PARTS = { app: "Opening Torch", work: "Work Torch does by itself", files: "Photos and files" } as const;
export type Part = keyof typeof PARTS;
export const CHECKS_A_DAY = 288, WORKER_QUIET_MIN = 5;

async function appAnswers() {
  try { const r = await fetch(`${env().APP_BASE_URL.replace(/\/+$/, "")}/api/health/live`, { redirect: "error", signal: AbortSignal.timeout(10_000) }); return r.ok; } catch { return false; }
}
async function filesWork() {
  const p = path.join(assetRoot(), `.check-${randomUUID()}`);
  try { await fs.mkdir(assetRoot(), { recursive: true }); await fs.writeFile(p, "ok"); return (await fs.readFile(p, "utf8")) === "ok"; } catch { return false; } finally { await fs.rm(p, { force: true }).catch(() => undefined); }
}
const queueWaits = async () => (await q1<{ late: boolean }>(`SELECT COALESCE(min(run_at) < now() - interval '15 minutes', false) late FROM graphile_worker.jobs WHERE run_at <= now() AND locked_at IS NULL AND attempts < max_attempts`))!.late;

const BAD: Record<Part, string> = { app: "Torch does not open for people. The worker could not reach it two times in a row.", work: "Work in the background is more than 15 minutes late.", files: "Torch cannot save or read files. The storage may be full." };
/** One check. A part is reported after two bad checks in a row, so a restart alone wakes nobody. */
export async function sample(look: Record<Part, () => Promise<boolean>> = { app: appAnswers, work: async () => !(await queueWaits()), files: filesWork }) {
  const now = {} as Record<Part, boolean>;
  await Promise.all((Object.keys(PARTS) as Part[]).map(async (p) => { now[p] = await look[p]().catch(() => false); }));
  const before = (await q1<{ value: { bad?: Part[] } }>(`SELECT value FROM system_settings WHERE key='health'`))?.value.bad ?? [], bad = (Object.keys(now) as Part[]).filter((p) => !now[p]);
  for (const p of Object.keys(now) as Part[]) {
    await q(`INSERT INTO health_days(day, part, ok, bad) VALUES ((now() AT TIME ZONE 'UTC')::date, $1, $2, $3) ON CONFLICT (day, part) DO UPDATE SET ok=health_days.ok+$2, bad=health_days.bad+$3`, [p, now[p] ? 1 : 0, now[p] ? 0 : 1]);
    if (now[p]) await clear(`part:${p}`, `Works again: ${PARTS[p].toLowerCase()}.`); else if (before.includes(p)) await raise(`part:${p}`, BAD[p]);
  }
  await q(`INSERT INTO system_settings(key, value) VALUES ('health', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify({ bad, at: new Date().toISOString() })]);
  const fresh = await newProblems();
  if (fresh.length) await tellOwner(fresh.length === 1 ? `A new problem in Torch: ${fresh[0]!.place}.` : `${fresh.length} new problems in Torch.`);
  await q(`DELETE FROM health_days WHERE day < (now() - interval '100 days')::date`); await q(`DELETE FROM app_errors WHERE last_at < now() - interval '60 days'`);
  return now;
}

/** The web app watches the worker, because a worker that stopped cannot say so. */
export async function watchWorker() {
  const w = await q1<{ quiet: boolean }>(`SELECT max(last_seen_at) < now() - make_interval(mins => $1) quiet FROM worker_heartbeats HAVING count(*) > 0`, [WORKER_QUIET_MIN]);
  if (w?.quiet) await raise("worker", "Torch stopped working in the background. Messages, reminders and posts wait. Restart the worker."); else if (w) await clear("worker", "Torch works in the background again.");
}

export type Day = { day: string; ok: number; bad: number; /** Checks that should have happened and did not: nobody was there to look. */ missing: number };
export type Status = { now: Record<Part, boolean | null>; days: Record<Part, Day[]>; incidents: { id: string; message: string; started_at: Date; solved_at: Date | null; solution: string | null }[]; since: string | null };
/** For everyone. It holds nothing about any business and nothing a stranger could use. */
export async function publicStatus(at = new Date()): Promise<Status> {
  const [beat, last, rows, incidents] = await Promise.all([
    q1<{ fresh: boolean }>(`SELECT COALESCE(max(last_seen_at) > now() - make_interval(mins => $1), false) fresh FROM worker_heartbeats`, [WORKER_QUIET_MIN]),
    q1<{ value: { bad?: Part[] }; fresh: boolean }>(`SELECT value, updated_at > now() - interval '12 minutes' fresh FROM system_settings WHERE key='health'`),
    q<{ day: string; part: Part; ok: number; bad: number }>(`SELECT day, part, ok, bad FROM health_days WHERE day > ($1::timestamptz AT TIME ZONE 'UTC')::date - 30 ORDER BY day`, [at]), openIncidents(true)]);
  const since = (await q1<{ day: string | null }>(`SELECT min(day) AS day FROM health_days`))?.day ?? null, today = at.toISOString().slice(0, 10), bad = last?.value.bad ?? [];
  const days = {} as Status["days"];
  for (const p of Object.keys(PARTS) as Part[]) days[p] = Array.from({ length: 30 }, (_, i) => new Date(+at - (29 - i) * 864e5).toISOString().slice(0, 10)).filter((d) => since !== null && d >= since).map((day) => {
    const r = rows.find((x) => x.day === day && x.part === p), ok = r?.ok ?? 0, no = r?.bad ?? 0;
    // The first day began somewhere in the middle, and today is not over.
    const due = day === since ? ok + no : day === today ? Math.floor((+at - Date.parse(`${day}T00:00:00Z`)) / 300_000) - 1 : CHECKS_A_DAY;
    return { day, ok, bad: no, missing: Math.max(0, due - ok - no) };
  });
  const seen = Boolean(last?.fresh && beat?.fresh);
  return { now: { app: true, work: beat?.fresh ? !bad.includes("work") : false, files: seen ? !bad.includes("files") : null }, days, incidents, since };
}
/** Of all checks that should have happened, how many were good. Missing checks count against Torch. */
export const share = (l: Day[]) => { const ok = l.reduce((n, d) => n + d.ok, 0), all = l.reduce((n, d) => n + d.ok + d.bad + d.missing, 0); return all ? Math.floor((ok / all) * 1000) / 10 : null; };

export const openIncidents = (recent = false) => q<Status["incidents"][number]>(`SELECT id, message, started_at, solved_at, solution FROM incidents WHERE solved_at IS NULL OR ($1 AND solved_at > now() - interval '30 days') ORDER BY started_at DESC LIMIT 30`, [recent]);
const Text = z.string().trim().min(5, "Write a little more").max(500);
export async function tellEveryone(userId: string, message: unknown) { const r = await q1<{ id: string }>(`INSERT INTO incidents(message) VALUES ($1) RETURNING id`, [Text.parse(message)]); await audit({ actor: `user:${userId}`, action: "incident.open", entityType: "incident", entityId: r!.id }); return r!; }
export async function solveIncident(userId: string, id: string, solution: unknown) { if (!(await q1(`UPDATE incidents SET solved_at=now(), solution=$2 WHERE id=$1 AND solved_at IS NULL RETURNING id`, [id, z.string().trim().max(500).parse(solution ?? "") || null]))) throw notFound("Notice"); await audit({ actor: `user:${userId}`, action: "incident.solved", entityType: "incident", entityId: id }); }
