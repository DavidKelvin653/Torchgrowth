import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { DONE_BEFORE, NAMES, stepOf, type Direction, type Step } from "./milestones";
import { options, ROUTES, topicOf, type Answers } from "./routes";

const word = z.string().trim().max(300);
export const AnswersInput = z.object({ niche: z.enum(["build", "content", "service", "other", "unsure", "business"]), enjoy: word, asked: word, device: z.enum(["phone", "both"]), minutes: z.union([z.literal(15), z.literal(30), z.literal(60), z.literal(120)]), money: z.enum(["none", "some"]), camera: z.enum(["yes", "voice", "no"]), people: z.enum(["alone", "people"]), aim: z.enum(["extra", "living", "company", "learn"]) }).partial().strict();
export type Who = { ws: string; user: string; tz: string };
export type State = "planned" | "active" | "blocked" | "complete" | "skipped";
type Row = { id: string; status: "asking" | "active" | "paused" | "left"; answers: Answers; direction: Direction | null; launch_on: string | null; started_at: Date | null; pace: number; reviewed_at: Date | null };
const COLS = `id, status, answers, direction, launch_on::text, started_at, pace, reviewed_at`;
export const todayOf = (tz: string) => DateTime.now().setZone(tz).toISODate()!;
const open = (w: Who, c?: PoolClient) => q1<Row>(`SELECT ${COLS} FROM paths WHERE workspace_id=$1 AND user_id=$2 AND status IN ('active','paused')${c ? " FOR UPDATE" : ""}`, [w.ws, w.user], c);
const note = (c: PoolClient, w: Who, id: string, kind: string, n: number | null, detail: string | null, source = "person") => q(`INSERT INTO path_events(path_id, workspace_id, n, kind, source, detail) VALUES ($1,$2,$3,$4,$5,$6)`, [id, w.ws, n, kind, source, detail], c);
/** The first step that is still to be done becomes the one for `day`. */
async function next(c: PoolClient, id: string, day: string) {
  await q(`UPDATE path_steps SET state='planned' WHERE path_id=$1 AND state='active'`, [id], c);
  await q(`UPDATE path_steps SET state=CASE WHEN state='planned' THEN 'active' ELSE state END, plan_on=$2 WHERE path_id=$1 AND n=(SELECT min(n) FROM path_steps WHERE path_id=$1 AND state IN ('planned','blocked'))`, [id, day], c);
}

export async function saveAnswers(w: Who, a: Answers) {
  await q(`INSERT INTO paths(workspace_id, user_id, answers) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, user_id) WHERE status='asking' DO UPDATE SET answers=$3, updated_at=now()`, [w.ws, w.user, JSON.stringify(a)]);
  return { ok: true };
}
export const ChooseInput = z.object({ route: z.string().max(40), also: z.string().max(40).nullable().default(null), audience: z.string().trim().min(3).max(200), problem: z.string().trim().min(3).max(200), stage: z.enum(["idea", "sample", "built", "customers"]).default("idea"), answers: AnswersInput.default({}) }).strict();
/** Starts a direction. The one before it is put aside with everything in it, never erased. */
export async function choose(w: Who, i: z.infer<typeof ChooseInput>) {
  return tx(async (c) => {
    const all = options(i.answers), pick = all.find((o) => o.id === i.route), also = i.also && i.also !== i.route ? all.find((o) => o.id === i.also) : null;
    if (!pick || (i.also && !also)) throw new AppError("UNKNOWN_ROUTE", "Choose one of the directions on the page", 400);
    const d: Direction = { route: pick.id, also: also?.id ?? null, title: also ? `${pick.title}, with an idea from “${also.title}”` : pick.title, topic: topicOf(i.answers), audience: i.audience, problem: i.problem, offer: also ? `${pick.offer}, and ${also.offer.charAt(0).toLowerCase()}${also.offer.slice(1)}` : pick.offer };
    const old = await open(w, c); if (old && old.direction!.title === d.title && old.direction!.audience === d.audience && old.direction!.problem === d.problem) { await q(`DELETE FROM paths WHERE workspace_id=$1 AND user_id=$2 AND status='asking'`, [w.ws, w.user], c); return { id: old.id }; } // pressed twice, or the same again
    if (old) { await q(`UPDATE paths SET status='left', updated_at=now() WHERE id=$1`, [old.id], c); await note(c, w, old.id, "left", null, null); }
    const asking = (await q1<{ id: string }>(`INSERT INTO paths(workspace_id, user_id, answers) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, user_id) WHERE status='asking' DO UPDATE SET answers=$3 RETURNING id`, [w.ws, w.user, JSON.stringify(i.answers)], c))!;
    await q(`UPDATE paths SET status='active', direction=$2, started_at=now(), updated_at=now() WHERE id=$1`, [asking.id, JSON.stringify(d)], c);
    await q(`INSERT INTO path_steps(path_id, workspace_id, n, state) SELECT $1, $2, n, CASE WHEN n=1 THEN 'complete' WHEN n<=$3 THEN 'skipped' ELSE 'planned' END FROM generate_series(1,8) n`, [asking.id, w.ws, DONE_BEFORE[i.stage]], c);
    await note(c, w, asking.id, "chosen", 1, `For: ${d.audience}\nProblem: ${d.problem}`); await next(c, asking.id, todayOf(w.tz)); return { id: asking.id };
  });
}
/** Opens the questions again with the old answers in them. Nothing changes until another direction is chosen. */
export async function askAgain(w: Who) {
  const p = await open(w); await q(`INSERT INTO paths(workspace_id, user_id, answers) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, user_id) WHERE status='asking' DO NOTHING`, [w.ws, w.user, JSON.stringify(p?.answers ?? {})]); return { ok: true };
}
/** Drops the open questions and keeps the direction there is. */
export async function keepCurrent(w: Who) { if (!(await open(w))) throw notFound("Path"); await q(`DELETE FROM paths WHERE workspace_id=$1 AND user_id=$2 AND status='asking'`, [w.ws, w.user]); return { ok: true }; }
export async function returnTo(w: Who, id: string) {
  return tx(async (c) => {
    const now = await open(w, c), p = await q1<Row>(`SELECT ${COLS} FROM paths WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='left' FOR UPDATE`, [w.ws, w.user, id], c); if (!p) throw notFound("Path");
    if (now) { await q(`UPDATE paths SET status='left', updated_at=now() WHERE id=$1`, [now.id], c); await note(c, w, now.id, "left", null, null); }
    await q(`UPDATE paths SET status='active', updated_at=now() WHERE id=$1`, [id], c); await q(`DELETE FROM paths WHERE workspace_id=$1 AND user_id=$2 AND status='asking'`, [w.ws, w.user], c); await note(c, w, id, "returned", null, null); await next(c, id, todayOf(w.tz)); return { id };
  });
}

/** What Torch's own records show since the direction began. Practice orders, test payments and simulated posts never count. */
export async function seen(ws: string, since: Date): Promise<Partial<Record<number, string>>> {
  const r = (await q1<{ joined: number; posts: number; paid: number; people: number; flows: number }>(`SELECT
    (SELECT count(*)::int FROM launch_signups WHERE workspace_id=$1 AND created_at>=$2) joined,
    (SELECT count(*)::int FROM posts p JOIN social_connections s ON s.id=p.connection_id WHERE p.workspace_id=$1 AND p.status='VERIFIED' AND s.provider<>'mock' AND p.updated_at>=$2) posts,
    (SELECT count(*)::int FROM commerce_orders WHERE workspace_id=$1 AND status='paid' AND total>0 AND occurred_at>=$2) paid,
    (SELECT count(DISTINCT contact_id)::int FROM commerce_orders WHERE workspace_id=$1 AND status='paid' AND total>0 AND occurred_at>=$2) people,
    (SELECT count(*)::int FROM workflows WHERE workspace_id=$1 AND status='active' AND active_since>=$2) flows`, [ws, since]))!;
  const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`, reach = [r.posts ? s(r.posts, "published post", "published posts") : "", r.joined ? s(r.joined, "person on your waiting list", "people on your waiting list") : ""].filter(Boolean).join(" and ");
  return { ...(reach ? { 5: reach } : {}), ...(r.paid ? { 6: s(r.paid, "paid order", "paid orders") } : {}), ...(r.paid > 1 ? { 7: `${r.paid} paid orders${r.people > 1 ? ` from ${r.people} customers` : ""}. Write down their costs too` } : {}), ...(r.flows ? { 8: s(r.flows, "workflow switched on", "workflows switched on") } : {}) };
}

const N = z.number().int().min(1).max(8), id = z.uuid();
export const StepInput = z.discriminatedUnion("op", [
  z.object({ op: z.literal("work"), path: id, n: N, text: z.string().max(8000) }).strict(), z.object({ op: z.literal("done"), path: id, n: N, text: z.string().trim().max(8000).default("") }).strict(),
  z.object({ op: z.literal("stuck"), path: id, n: N, text: z.string().trim().max(500).default("") }).strict(), z.object({ op: z.literal("move"), path: id, n: N, days: z.number().int().min(0).max(60) }).strict(),
  z.object({ op: z.literal("skip"), path: id, n: N }).strict(), z.object({ op: z.literal("reopen"), path: id, n: N }).strict(),
  z.object({ op: z.literal("edit"), path: id, audience: z.string().trim().min(3).max(200), problem: z.string().trim().min(3).max(200) }).strict(),
  z.object({ op: z.literal("pause"), path: id }).strict(), z.object({ op: z.literal("resume"), path: id }).strict(), z.object({ op: z.literal("review"), path: id, take: z.string().max(20).nullable() }).strict(), z.object({ op: z.literal("launch"), path: id, on: z.iso.date().nullable() }).strict(),
]);
/** `path` is the one the person looked at, so a second tab cannot change another direction by mistake. */
export async function change(w: Who, i: z.infer<typeof StepInput>) {
  const found = i.op === "done" ? await (async () => { const p = await open(w); return p?.started_at ? (await seen(w.ws, p.started_at))[i.n] ?? null : null; })() : null;
  return tx(async (c) => {
    const p = await open(w, c), today = todayOf(w.tz); if (!p || p.id !== i.path) throw conflict("PATH_CHANGED", "Your path changed in the meantime. Reload the page.");
    await q(`UPDATE paths SET updated_at=now() WHERE id=$1`, [p.id], c);
    if (i.op === "resume") { if (p.status === "paused") { await q(`UPDATE paths SET status='active' WHERE id=$1`, [p.id], c); await note(c, w, p.id, "resumed", null, null); await next(c, p.id, today); } return { ok: true }; }
    if (i.op === "pause") { if (p.status === "active") { await q(`UPDATE paths SET status='paused' WHERE id=$1`, [p.id], c); await note(c, w, p.id, "paused", null, null); } return { ok: true }; }
    if (i.op === "review") {
      // Only what the page could have offered from the same facts. The person decides, and no change is a fine answer.
      const r = await reviewOf(w, p, c); if (!r) return { ok: true }; const take = i.take === null ? null : r.changes.find((x) => x.id === i.take); if (take === undefined) throw conflict("PATH_CHANGED", "Something changed in the meantime. Reload the page.");
      await q(`UPDATE paths SET reviewed_at=now() WHERE id=$1`, [p.id], c); await note(c, w, p.id, "reviewed", null, take?.what ?? "No change"); if (!take) return { ok: true }; const [kind, arg] = take.id.split(":"), n = Number(arg);
      if (kind === "pace") { await q(`UPDATE paths SET pace=$2 WHERE id=$1`, [p.id, n], c); await q(`UPDATE path_steps SET plan_on=$2 WHERE path_id=$1 AND state='active' AND plan_on > $3`, [p.id, DateTime.fromISO(today).plus({ days: n }).toISODate(), today], c); }
      if (kind === "open") { await q(`UPDATE path_steps SET state='planned' WHERE path_id=$1 AND n=$2 AND state='skipped'`, [p.id, n], c); await note(c, w, p.id, "reopened", n, null); await next(c, p.id, today); }
      if (kind === "finish") { await q(`UPDATE path_steps SET state='complete', blocker=NULL WHERE path_id=$1 AND n=$2`, [p.id, n], c); await note(c, w, p.id, "done", n, take.proof!, "record"); await next(c, p.id, today); }
      return { ok: true };
    }
    if (i.op === "launch") { if (i.on && (i.on <= today || i.on > DateTime.fromISO(today).plus({ years: 1 }).toISODate()!)) throw new AppError("BAD_DATE", "Choose a day after today and within a year", 400); await q(`UPDATE paths SET launch_on=$2 WHERE id=$1`, [p.id, i.on], c); return { ok: true }; }
    if (i.op === "edit") { await q(`UPDATE paths SET direction=direction || $2 WHERE id=$1`, [p.id, JSON.stringify({ audience: i.audience, problem: i.problem })], c); await note(c, w, p.id, "edited", 1, `For: ${i.audience}\nProblem: ${i.problem}`); return { ok: true }; }
    const s = (await q1<{ state: State; work: string | null }>(`SELECT state, work FROM path_steps WHERE path_id=$1 AND n=$2 FOR UPDATE`, [p.id, i.n], c))!, over = s.state === "complete" || s.state === "skipped";
    if (i.op === "reopen") { if (!over) return { ok: true }; await q(`UPDATE path_steps SET state='planned' WHERE path_id=$1 AND n=$2`, [p.id, i.n], c); await note(c, w, p.id, "reopened", i.n, null); await next(c, p.id, today); return { ok: true }; }
    // The same press twice, or a step finished in another tab: nothing more to do.
    if (over) return { ok: true };
    switch (i.op) {
      case "work": await q(`UPDATE path_steps SET work=$3 WHERE path_id=$1 AND n=$2`, [p.id, i.n, i.text], c); break;
      case "move": await q(`UPDATE path_steps SET plan_on=$3 WHERE path_id=$1 AND n=$2`, [p.id, i.n, DateTime.fromISO(today).plus({ days: i.days }).toISODate()], c); await note(c, w, p.id, "moved", i.n, null); break;
      case "stuck": await q(`UPDATE path_steps SET state='blocked', blocker=$3, plan_on=$4 WHERE path_id=$1 AND n=$2`, [p.id, i.n, i.text || null, today], c); await note(c, w, p.id, "stuck", i.n, i.text || null); break;
      case "skip": await q(`UPDATE path_steps SET state='skipped', blocker=NULL WHERE path_id=$1 AND n=$2`, [p.id, i.n], c); await note(c, w, p.id, "skipped", i.n, null); await next(c, p.id, today); break;
      case "done": {
        if (i.text === stepOf(p.direction!, i.n).sheet.trim()) i.text = ""; // an untouched sheet is not evidence
        if (i.text.length < 3 && !found) throw new AppError("EVIDENCE_NEEDED", "Write a few words about what you did, or a link to it", 400);
        await q(`UPDATE path_steps SET state='complete', blocker=NULL, work=COALESCE(NULLIF($3,''), work) WHERE path_id=$1 AND n=$2`, [p.id, i.n, i.text], c);
        if (i.text.length >= 3) await note(c, w, p.id, "done", i.n, i.text); if (found) await note(c, w, p.id, "done", i.n, found, "record");
        await next(c, p.id, DateTime.fromISO(today).plus({ days: p.pace }).toISODate()!); // one thing a day, or the pace they chose; the next can be started early
      }
    }
    return { ok: true };
  });
}

export type Change = { id: string; what: string; why: string; proof?: string };
export type Review = { done: number; stuck: number; moved: number; changes: Change[] };
/** Once a week, a look back with at most three changes to choose from. The same facts always give the same ones. */
async function reviewOf(w: Who, p: Row, c?: PoolClient): Promise<Review | null> {
  const week = Date.now() - 7 * 86400_000; if (p.status !== "active" || !p.started_at || +p.started_at > week || (p.reviewed_at && +p.reviewed_at > week)) return null;
  const steps = await q<{ n: number; state: State }>(`SELECT n, state FROM path_steps WHERE path_id=$1 ORDER BY n`, [p.id], c), e = (await q1<{ done: number; stuck: number; moved: number }>(`SELECT count(DISTINCT n) FILTER (WHERE kind='done')::int done, count(*) FILTER (WHERE kind='stuck')::int stuck, count(*) FILTER (WHERE kind='moved')::int moved FROM path_events WHERE path_id=$1 AND created_at > now() - interval '7 days'`, [p.id], c))!, records = await seen(w.ws, p.started_at), changes: Change[] = [], is = (n: number) => steps.find((s) => s.n === n)?.state;
  const proven = steps.find((s) => s.state !== "complete" && records[s.n]); if (!steps.some((s) => s.state !== "complete" && s.state !== "skipped") && !proven) return null;
  if (proven) changes.push({ id: `finish:${proven.n}`, what: `Mark “${NAMES[proven.n - 1]}” as done`, why: `Torch has a record of it: ${records[proven.n]}.`, proof: records[proven.n] });
  if (is(3) === "skipped" && !records[6] && steps.some((s) => s.n > 3 && s.state === "complete")) changes.push({ id: "open:3", what: `Go back to “${NAMES[2]}”`, why: "You are building, and nobody has said yet that they want it." });
  if (e.done === 0 || e.moved >= 2) { if (p.pace < 7) changes.push({ id: `pace:${p.pace === 1 ? 3 : 7}`, what: p.pace === 1 ? "One step every three days" : "One step a week", why: e.done === 0 ? "No step fitted into this week." : `You moved a step ${e.moved} times.` }); }
  else if (p.pace > 1 && e.done >= (p.pace === 3 ? 3 : 1) && !e.stuck) changes.push({ id: `pace:${p.pace === 7 ? 3 : 1}`, what: p.pace === 7 ? "One step every three days" : "One step a day", why: `You finished ${e.done} ${e.done === 1 ? "step" : "steps"} without getting stuck.` });
  return { ...e, changes };
}

export type StepView = { n: number; name: string; state: State; planOn: string | null; blocker: string | null; work: string | null; seen: string | null; proof: { text: string; by: "person" | "record"; at: string }[] };
export type PathView = {
  asking: { answers: Answers; canKeep: boolean } | null;
  path: { id: string; paused: boolean; direction: Direction; launchOn: string | null; steps: StepView[]; today: (Step & { late: boolean; early: boolean; small: string }) | null; week: { done: number; stuck: number; moved: number } | null; pace: number; review: Review | null; handoff: ("torchforge" | "infarate")[] } | null;
  before: { id: string; title: string; done: number; at: string }[];
};
export async function view(w: Who): Promise<PathView> {
  const rows = await q<Row & { at: Date }>(`SELECT ${COLS}, updated_at at FROM paths WHERE workspace_id=$1 AND user_id=$2 ORDER BY updated_at DESC`, [w.ws, w.user]), p = rows.find((r) => r.status === "active" || r.status === "paused"), asking = rows.find((r) => r.status === "asking"), today = todayOf(w.tz);
  const steps = await q<{ path_id: string; n: number; state: State; plan_on: string | null; blocker: string | null; work: string | null }>(`SELECT path_id, n, state, plan_on::text, blocker, work FROM path_steps WHERE path_id=ANY($1) ORDER BY n`, [rows.map((r) => r.id)]);
  const before = rows.filter((r) => r.status === "left").map((r) => ({ id: r.id, title: r.direction!.title, done: steps.filter((s) => s.path_id === r.id && s.state === "complete").length, at: r.at.toISOString() }));
  const ask = asking ? { answers: asking.answers, canKeep: Boolean(p) } : null; if (!p) return { asking: ask, path: null, before };
  const events = await q<{ n: number | null; kind: string; source: "person" | "record"; detail: string | null; created_at: Date }>(`SELECT n, kind, source, detail, created_at FROM path_events WHERE path_id=$1 ORDER BY id`, [p.id]), records = await seen(w.ws, p.started_at!), d = p.direction!;
  const list = steps.filter((s) => s.path_id === p.id).map((s) => ({ n: s.n, name: NAMES[s.n - 1]!, state: s.state, planOn: s.plan_on, blocker: s.blocker, work: s.work, seen: records[s.n] ?? null, proof: events.filter((e) => e.n === s.n && (e.kind === "done" || e.kind === "chosen") && e.detail).map((e) => ({ text: e.detail!, by: e.source, at: e.created_at.toISOString() })) }));
  const cur = list.find((s) => s.state === "active" || s.state === "blocked"), week = Date.now() - 7 * 86400_000, recent = events.filter((e) => e.created_at.getTime() > week), count = (k: string) => new Set(recent.filter((e) => e.kind === k).map((e) => `${e.n}:${k === "done" ? "" : e.created_at.toISOString()}`)).size;
  return { asking: ask, before, path: { id: p.id, paused: p.status === "paused", direction: d, launchOn: p.launch_on, steps: list, today: cur ? { ...stepOf(d, cur.n), late: Boolean(cur.planOn && cur.planOn < today), early: Boolean(cur.planOn && cur.planOn > today) } : null, week: p.started_at!.getTime() < week ? { done: count("done"), stuck: count("stuck"), moved: count("moved") } : null, pace: p.pace, review: await reviewOf(w, p), handoff: ROUTES.find((r) => r.id === d.route)?.handoff ?? [] } };
}

/** What is still missing before a launch. From real records, and a date never overrides it. */
export async function readiness(w: Who): Promise<{ label: string; ok: boolean; href: string; fix: string }[]> {
  const r = (await q1<{ product: boolean; page: boolean; waiting: number; stop: boolean }>(`SELECT
    EXISTS (SELECT 1 FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND (approved_description<>'' OR cardinality(approved_facts)>0)) product,
    EXISTS (SELECT 1 FROM launches WHERE workspace_id=$1 AND status='planning' AND published) page,
    ((SELECT count(*) FROM posts WHERE workspace_id=$1 AND status='AWAITING_APPROVAL') + (SELECT count(*) FROM agent_approvals WHERE workspace_id=$1 AND status='pending' AND expires_at>now()))::int waiting,
    COALESCE((SELECT (value->>'stopped')::boolean FROM system_settings WHERE key='global_stop'), false) stop`, [w.ws]))!;
  const p = await open(w), steps = p ? await q<{ n: number }>(`SELECT n FROM path_steps WHERE path_id=$1 AND state IN ('complete','skipped')`, [p.id]) : [], has = (n: number) => steps.some((s) => s.n === n);
  return [
    { label: "Someone said they want it", ok: has(3), href: "/path", fix: "Finish “Check that people want it”" }, { label: "The first version is ready", ok: has(4), href: "/path", fix: "Finish “Build a first version”" },
    { label: "Your words about it are approved", ok: r.product, href: "/library", fix: "Add it with an approved description" }, { label: "The waiting list is open", ok: r.page, href: "/launches", fix: "Publish the page of your launch" },
    { label: "Nothing waits for your decision", ok: r.waiting === 0, href: "/approvals", fix: `Decide on ${r.waiting} waiting` }, { label: "Sending is not stopped", ok: !r.stop, href: "/settings", fix: "The emergency stop is on" },
  ];
}
/** For the Arena: one line, no answers. */
export async function oneLine(w: Who) { const v = await view(w); return v.path ? { paused: v.path.paused, step: v.path.today ? (v.path.today.late ? v.path.today.small : v.path.today.do) : null } : { paused: false, step: null }; }
