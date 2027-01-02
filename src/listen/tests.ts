import { DateTime } from "luxon";
import { z } from "zod";
import { createTrackedLink } from "@/domain/conversions";
import { twoProportionP } from "@/domain/growth";
import { audit } from "@/lib/audit";
import { q, q1, tx, type Queryable } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, conflict, notFound } from "@/lib/errors";

/**
 * Two ways of answering, compared. What is expected, for whom and for how long is written first. Nobody is told a winner before the end,
 * and both sides count only people who had the same seven days.
 */
export const LEAST = 100;
export type Arm = { visitors: number; reached: number };
export type Result = { from: "measured" | "typed"; a: Arm; b: Arm; winner: "A" | "B" | null; say: string; early: boolean };
export type Test = { id: string; idea: string; audience: string; a: string; b: string; goal: string; days: number; started: string; /** Both sides are complete after this day. */ until: string; ready: boolean; linkA: string | null; linkB: string | null; now: { a: Arm; b: Arm } | null; result: Result | null; lesson: string | null };
type Row = { id: string; idea: string; audience: string; a: string; b: string; goal: string; days: number; started_at: Date; code_a: string | null; code_b: string | null; link_a: string | null; link_b: string | null; result: Result | null; lesson: string | null };

const pct = (x: Arm) => `${((x.reached / x.visitors) * 100).toFixed(1).replace(/\.0$/, "")}%`;
export function judge(a: Arm, b: Arm, early: boolean): { winner: "A" | "B" | null; say: string } {
  if (Math.min(a.visitors, b.visitors) < LEAST) return { winner: null, say: `Too few people to tell: ${a.visitors} and ${b.visitors}. At least ${LEAST} on each side are needed.` };
  const say = `A ${pct(a)}, B ${pct(b)}.`; if (early) return { winner: null, say: `${say} It was ended before its time, so no winner is named.` };
  const p = twoProportionP(a.reached, a.visitors, b.reached, b.visitors); if (p === null || p >= 0.05) return { winner: null, say: `${say} That can easily be chance.` };
  const winner = b.reached / b.visitors > a.reached / a.visitors ? "B" as const : "A" as const; return { winner, say: `${winner} did better: ${say} Chance alone would rarely do this. It does not prove why.` };
}
async function arms(ws: string, mission: string, t: Row, now: Date, c?: Queryable): Promise<{ a: Arm; b: Arm } | null> {
  if (!t.link_a || !t.link_b || !(await q1(`SELECT 1 FROM listen_measures WHERE workspace_id=$1 AND mission_id=$2`, [ws, mission], c))) return null;
  const r = await q<{ link: string; visitors: number; reached: number }>(`WITH v AS (SELECT DISTINCT ON (o.who) o.who, o.happened_at first, k.link_id link FROM listen_outcomes o JOIN link_clicks k ON k.id=o.click WHERE o.workspace_id=$1 AND o.mission_id=$2 AND o.kind='visit' AND o.click>0 ORDER BY o.who, o.happened_at, o.id)
    SELECT v.link, count(*)::int visitors, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM listen_outcomes s JOIN listen_outcomes y ON y.mission_id=s.mission_id AND y.kind='visit' AND y.click=s.click WHERE s.mission_id=$2 AND s.kind='success' AND s.click>0 AND y.who=v.who AND s.happened_at >= v.first AND s.happened_at < v.first + interval '7 days'))::int reached
      FROM v WHERE v.link IN ($3,$4) AND v.first >= $5 AND v.first < $5::timestamptz + make_interval(days => $6) AND v.first + interval '7 days' <= $7 GROUP BY v.link`, [ws, mission, t.link_a, t.link_b, t.started_at, t.days, now], c), of = (l: string) => { const x = r.find((y) => y.link === l); return { visitors: x?.visitors ?? 0, reached: x?.reached ?? 0 }; };
  return { a: of(t.link_a), b: of(t.link_b) };
}
const COLS = `t.id, t.idea, t.audience, t.a, t.b, t.goal, t.days, t.started_at, t.link_a, t.link_b, t.result, t.lesson, (SELECT code FROM tracked_links WHERE id=t.link_a) code_a, (SELECT code FROM tracked_links WHERE id=t.link_b) code_b`;
const until = (t: Row, tz: string) => DateTime.fromJSDate(t.started_at, { zone: tz }).plus({ days: t.days + 7 }), url = (code: string | null) => (code ? `${env().APP_BASE_URL.replace(/\/$/, "")}/r/${code}` : null);
export async function testsOf(ws: { id: string; timezone: string }, mission: string, now = new Date()): Promise<Test[]> {
  const rows = await q<Row>(`SELECT ${COLS} FROM listen_tests t WHERE t.workspace_id=$1 AND t.mission_id=$2 ORDER BY (t.ended_at IS NOT NULL), t.started_at DESC LIMIT 20`, [ws.id, mission]);
  return Promise.all(rows.map(async (t) => ({ id: t.id, idea: t.idea, audience: t.audience, a: t.a, b: t.b, goal: t.goal, days: t.days, started: t.started_at.toISOString(), until: until(t, ws.timezone).setLocale("en-GB").toFormat("d LLLL"), ready: until(t, ws.timezone).toJSDate() <= now, linkA: url(t.code_a), linkB: url(t.code_b), now: t.result ? null : await arms(ws.id, mission, t, now), result: t.result, lesson: t.lesson })));
}

const s = (n: number) => z.string().trim().max(n), N = z.number().int().min(0).max(1e9), ArmIn = z.object({ visitors: N, reached: N }).strict().refine((x) => x.reached <= x.visitors, "More people reached the goal than came");
const Start = z.object({ id: z.uuid(), idea: s(300).min(1, "What do you expect?"), audience: s(200).default(""), a: s(300).min(1, "What is the first way?"), b: s(300).min(1, "What is the second way?"), days: z.number().int().min(7).max(60).default(14) }).strict().refine((x) => x.a.toLowerCase() !== x.b.toLowerCase(), "Both ways are the same");
export async function testOp(ws: { id: string; timezone: string }, user: string, op: string, b: Record<string, unknown>, now: Date) {
  const log = (what: string, id: string) => audit({ workspaceId: ws.id, actor: `user:${user}`, action: `listen.${what}`, entityType: "listen", entityId: id });
  if (op === "test.start") {
    const i = Start.parse(b), m = await q1<{ simulated: boolean; state: string; success: string; brand: string; goal: string | null; url: string | null; on: boolean }>(`SELECT m.simulated, m.state, m.success, m.brand, x.goal, l.destination_url url, EXISTS (SELECT 1 FROM listen_tests t WHERE t.mission_id=m.id AND t.ended_at IS NULL) "on" FROM listen_missions m LEFT JOIN listen_measures x ON x.mission_id=m.id AND x.stopped_at IS NULL LEFT JOIN tracked_links l ON l.id=x.link_id WHERE m.workspace_id=$1 AND m.id=$2`, [ws.id, i.id]); if (!m) throw notFound("Mission");
    if (m.simulated) throw conflict("EXAMPLE", "The example cannot be changed. Begin your own mission."); if (m.state !== "active") throw conflict("PAUSED", "This mission is not running"); if (m.on) throw conflict("RUNNING", "One comparison at a time. End the other one first.");
    const goal = m.goal ?? m.success; if (!goal) throw new AppError("GOAL", "Write what counts as a success first, under Mission", 422);
    const link = async (n: string) => (m.url ? (await createTrackedLink(ws.id, user, { destinationUrl: m.url, label: `Listening: ${m.brand}, way ${n}`, appendClickId: true })).id : null), la = await link("A"), lb = await link("B");
    const r = await q1<{ id: string }>(`INSERT INTO listen_tests(workspace_id, mission_id, idea, audience, a, b, link_a, link_b, goal, days, started_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`, [ws.id, i.id, i.idea, i.audience, i.a, i.b, la, lb, goal, i.days, now, user]);
    if (!r) { await q(`DELETE FROM tracked_links WHERE workspace_id=$1 AND id=ANY($2)`, [ws.id, [la, lb].filter(Boolean)]); throw conflict("RUNNING", "One comparison at a time. End the other one first."); } await log("test_start", r.id); return { ok: true, id: r.id };
  }
  if (op === "test.end") {
    const i = z.object({ id: z.uuid(), lesson: s(500).default(""), typed: z.object({ a: ArmIn, b: ArmIn }).strict().optional() }).strict().parse(b);
    return tx(async (c) => {
      const t = await q1<Row & { mission_id: string }>(`SELECT ${COLS}, t.mission_id FROM listen_tests t WHERE t.workspace_id=$1 AND t.id=$2 AND t.ended_at IS NULL FOR UPDATE`, [ws.id, i.id], c); if (!t) throw notFound("Comparison");
      const counted = await arms(ws.id, t.mission_id, t, now, c); if (counted && i.typed) throw conflict("MEASURED", "Your website counts this one. Typed numbers are not mixed in."); if (!counted && !i.typed) throw new AppError("NUMBERS", "Write how many came and how many reached the goal, for both ways", 422);
      const x = counted ?? i.typed!, early = until(t, ws.timezone).toJSDate() > now, result: Result = { from: counted ? "measured" : "typed", a: x.a, b: x.b, early, ...judge(x.a, x.b, early) };
      await q(`UPDATE listen_tests SET ended_at=$3, result=$4, lesson=$5 WHERE workspace_id=$1 AND id=$2`, [ws.id, t.id, now, JSON.stringify(result), i.lesson || null], c); await audit({ workspaceId: ws.id, actor: `user:${user}`, action: "listen.test_end", entityType: "listen", entityId: t.id }, c); return { ok: true };
    });
  }
  throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
}
