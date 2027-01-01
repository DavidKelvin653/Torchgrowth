import { DateTime } from "luxon";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { show } from "@/lib/minor";
import type { Role } from "@/lib/roles";
import { listWorkspaces, type Workspace } from "@/lib/workspace";
import { STUDIOS } from "@/lib/studios";
import { listApprovals } from "@/agents/guardian";
import { careerRow, view as careerView } from "@/career/store";
import { soon } from "@/career/plan";
import { listProposals } from "@/domain/proposals";
import { preparedWork } from "@/domain/prepared";
import { fullView, listJoint } from "@/joint/joint";
import { view as pathView } from "@/path/path";
import { brief } from "@/rise/brief";

/**
 * Small tiles on one page. A web app cannot put them on a phone's home screen, so this is the page to open instead. Every tile is read fresh with this
 * person's rights in the business it belongs to. Nothing here approves, pays, sends or publishes: a tile only opens a page.
 */
export const KINDS = { morning: "Morning briefing", business: "Live business", growth: "My next step", radar: "Opportunities", voice: "Talk to Torch", activity: "Agent activity" } as const;
export type Kind = keyof typeof KINDS;
type Row = { id: string; kind: Kind; workspace_id: string | null; studio: "growth" | "business" | null; mission_id: string | null; source: "path" | "career" | "market" | null; size: "small" | "medium" | "large"; privacy: "private" | "shown" | "hidden" };
export type Detail = { lines: string[]; /** When the newest thing in it was true, and whether that is long ago. */ asOf: string | null; old: boolean };
export type Tile = Omit<Row, "workspace_id"> & { workspaceId: string | null; name: string; scope: string; href: string; act: string; /** Safe to be seen by anybody who looks at the screen. */ line: string; detail: Detail | null };
const COLS = `id, kind, workspace_id, studio, mission_id, source, size, privacy`;
const QUIET: Record<Kind, string> = { morning: "Your briefing is ready to open.", business: "Your figures are hidden.", growth: "Your next step is ready.", radar: "Your list is ready to open.", voice: "Starts only when you tap Talk.", activity: "Open to see what the agents do." };
const ACT: Record<Kind, string> = { morning: "Hear or read it", business: "Open the report", growth: "Go on", radar: "Open the list", voice: "Open", activity: "See the work" };
const many = (n: number, a: string, b: string) => `${n} ${n === 1 ? a : b}`;
const href = (r: Row) => (r.kind === "morning" ? "/rise" : r.kind === "voice" ? "/rise?talk=1" : r.kind === "business" ? (r.mission_id ? `/joint?m=${r.mission_id}` : "/money?view=report") : r.kind === "growth" ? (r.source === "career" ? "/career" : "/path") : r.kind === "radar" ? (r.source === "career" ? "/career?view=jobs" : "/opportunities") : "/approvals");

async function detail(r: Row, ws: (Workspace & { role: Role }) | null, user: string, now: Date): Promise<Detail> {
  const none = (...lines: string[]): Detail => ({ lines, asOf: null, old: false });
  if (r.kind === "voice") return none("You see the microphone sign while Torch listens. Leaving the page stops it.");
  if (r.kind === "morning") { const b = await brief(ws!, user, undefined, now), p = b.points[0]; return p ? { lines: [p.say, p.act], asOf: p.asOf, old: p.old } : none("Nothing recorded to report yet."); }
  if (r.kind === "growth" && r.source === "path") { const p = (await pathView({ ws: ws!.id, user, tz: ws!.timezone })).path; return !p ? none("Your path has not begun.") : p.paused ? none("Your path is paused.") : p.today ? none(p.today.name, `Step ${p.today.n} of ${p.steps.length}. ${many(p.steps.filter((s) => s.state === "complete").length, "step", "steps")} done.`, p.today.small) : none("Every step is done."); }
  if (r.kind === "radar" && r.source === "market") { const p = (await listProposals(ws!.id)).filter((x) => x.origin === "radar"), last = p.map((x) => x.created_at).sort((a, b) => +new Date(b) - +new Date(a))[0]; return p.length ? { lines: [`${many(p.length, "opportunity", "opportunities")} to look at.`, p[0]!.title], asOf: last ? new Date(last).toISOString() : null, old: Boolean(last && now.getTime() - +new Date(last) > 14 * 864e5) } : none("No opportunity with enough evidence now."); }
  if (r.kind === "growth" || r.kind === "radar") {
    const c = await careerView(user, ws?.timezone ?? "UTC", now); if (!c) return none("You have not begun Your career yet."); if (c.career.paused) return none("Your plan is paused.");
    if (r.kind === "growth") { const m = c.plan.steps.find((s) => s.n === c.plan.current); return none(...(m ? [m.name, `So far: ${m.have}.`] : ["You went through the whole plan."]), ...(c.task && !c.doneToday ? [`Today: ${c.task.title}`] : [])); }
    const s = soon(c), open = c.jobs.filter((j) => j.stage === "saved" || j.stage === "preparing").length - c.jobs.filter((j) => (j.stage === "saved" || j.stage === "preparing") && (j.closed_at || (j.closes_on && j.closes_on < c.today))).length, read = c.jobs.map((j) => j.checked_at).filter((d): d is Date => Boolean(d)).sort((a, b) => +new Date(b) - +new Date(a))[0];
    return { lines: [`${many(open, "open role", "open roles")} saved, ${s.closing.length} closing within a week.`, ...s.interviews.slice(0, 1).map((j) => `Interview for ${j.title} on ${DateTime.fromISO(j.next_on!).toFormat("d LLLL")}.`), ...s.closing.slice(0, 2).map((j) => `${j.title} closes on ${DateTime.fromISO(j.closes_on!).toFormat("d LLLL")}.`)], asOf: read ? new Date(read).toISOString() : null, old: Boolean(read && now.getTime() - +new Date(read) > 4 * 864e5) };
  }
  if (r.kind === "business") {
    if (r.mission_id) { const m = await fullView(ws!.id, r.mission_id); return none(m.title, `${many(m.counts.signups, "person", "people")} joined, ${many(m.results.orders, "paid order", "paid orders")}, ${show(m.results.net, m.currency)} after refunds.`, `Since ${DateTime.fromISO(m.starts_on).toFormat("d LLLL")}.`); }
    const p = await q<{ currency: string; week: string; n: number; last: Date }>(`SELECT p.currency, sum(p.amount-p.refunded)::text week, count(*)::int n, max(p.paid_at) "last" FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND p.status='confirmed' AND p.mode<>'test' AND COALESCE(NOT i.test, true) AND p.paid_at >= $2::timestamptz - interval '7 days' AND p.paid_at <= $2 GROUP BY 1 ORDER BY 3 DESC`, [ws!.id, now]);
    return p.length ? { lines: p.slice(0, 2).map((x) => `${show(x.week, x.currency)} from ${many(x.n, "confirmed payment", "confirmed payments")} in the last 7 days, after refunds.`), asOf: p[0]!.last.toISOString(), old: false } : none("No confirmed payment in the last 7 days.");
  }
  const [asks, ready, c] = await Promise.all([listApprovals(ws!.id), preparedWork(ws!.id), q1<{ running: number; stopped: number; done: number }>(`SELECT (SELECT count(*) FROM missions WHERE workspace_id=$1 AND status IN ('planning','active'))::int + (SELECT count(*) FROM workflow_runs WHERE workspace_id=$1 AND NOT dry AND status IN ('running','waiting'))::int running,
    (SELECT count(*) FROM missions WHERE workspace_id=$1 AND status='failed' AND updated_at > $2::timestamptz - interval '7 days')::int + (SELECT count(*) FROM workflow_runs WHERE workspace_id=$1 AND NOT dry AND status='failed' AND created_at > $2::timestamptz - interval '7 days')::int stopped,
    (SELECT count(*) FROM missions WHERE workspace_id=$1 AND status='completed' AND updated_at > $2::timestamptz - interval '7 days')::int + (SELECT count(*) FROM workflow_runs WHERE workspace_id=$1 AND NOT dry AND status='done' AND created_at > $2::timestamptz - interval '7 days')::int done`, [ws!.id, now])]);
  return none(`${asks.length + ready.length} waiting for your yes or no.`, `${c!.running} running, ${c!.stopped} stopped with a problem and ${c!.done} finished in the last 7 days.`);
}

const shape = (r: Row, ws: Workspace | null): Omit<Tile, "detail"> => { const { workspace_id, ...x } = r; return { ...x, workspaceId: workspace_id, name: KINDS[r.kind], scope: [ws?.name ?? "Only you", r.studio && STUDIOS[r.studio].name].filter(Boolean).join(", "), href: href(r), act: ACT[r.kind], line: r.privacy === "hidden" ? "Hidden." : QUIET[r.kind] }; };
/** A business that someone left, or where they now see only their own customers, takes its tiles along. */
async function mine(user: string) { const all = await listWorkspaces(user), may = new Map(all.filter((w) => w.role !== "staff").map((w) => [w.id, w as Workspace & { role: Role }])), rows = await q<Row>(`SELECT ${COLS} FROM glance_tiles WHERE user_id=$1 ORDER BY place, created_at`, [user]); return { may, rows: rows.filter((r) => !r.workspace_id || may.has(r.workspace_id)) }; }
/** Figures and names go along only for tiles that the person set to show them. */
export async function glance(user: string, now = new Date()): Promise<{ tiles: Tile[]; at: string }> {
  const { may, rows } = await mine(user); return { at: now.toISOString(), tiles: await Promise.all(rows.map(async (r) => { const ws = r.workspace_id ? may.get(r.workspace_id)! : null; return { ...shape(r, ws), detail: r.privacy === "shown" ? await detail(r, ws, user, now).catch(() => null) : null }; })) };
}
/** One tile at the person's tap. Hidden stays hidden until its setting is changed. */
export async function reveal(user: string, id: string, now = new Date()): Promise<Detail> {
  const { may, rows } = await mine(user), r = rows.find((x) => x.id === id); if (!r) throw notFound("Tile"); if (r.privacy === "hidden") throw new AppError("HIDDEN", "This tile is hidden", 409);
  return detail(r, r.workspace_id ? may.get(r.workspace_id)! : null, user, now);
}
export type Choice = { workspaces: { id: string; name: string; missions: { id: string; title: string }[] }[]; career: boolean };
export async function choices(user: string): Promise<Choice> { const { may } = await mine(user); return { career: Boolean(await careerRow(user)), workspaces: await Promise.all([...may.values()].map(async (w) => ({ id: w.id, name: w.name, missions: (await listJoint(w.id)).map((m) => ({ id: m.id, title: m.title })) }))) }; }

const Id = z.uuid(), Size = z.enum(["small", "medium", "large"]), Privacy = z.enum(["private", "shown", "hidden"]);
const Add = z.object({ kind: z.enum(Object.keys(KINDS) as [Kind]), workspaceId: Id.nullish(), studio: z.enum(["growth", "business"]).nullish(), missionId: Id.nullish(), source: z.enum(["path", "career", "market"]).nullish() }).strict();
export async function change(user: string, op: string, b: Record<string, unknown>) {
  const { may } = await mine(user);
  const add = async (raw: unknown) => {
    const i = Add.parse(raw), source = i.kind === "growth" ? (i.source === "career" ? "career" : "path") : i.kind === "radar" ? (i.source === "career" ? "career" : "market") : null, own = source === "career", ws = own ? null : may.get(i.workspaceId ?? ""); if (!own && !ws) throw notFound("Business");
    if (i.missionId && (i.kind !== "business" || !(await q1(`SELECT 1 FROM joint_missions WHERE id=$1 AND workspace_id=$2`, [i.missionId, ws!.id])))) throw notFound("Mission");
    await tx(async (c) => { await q(`SELECT 1 FROM users WHERE id=$1 FOR UPDATE`, [user], c); const n = (await q1<{ n: number; p: number }>(`SELECT count(*)::int n, COALESCE(max(place),0)::int p FROM glance_tiles WHERE user_id=$1`, [user], c))!; if (n.n >= 12) throw conflict("LIMIT", "Twelve tiles are the most. Remove one first."); await q(`INSERT INTO glance_tiles(user_id, kind, workspace_id, studio, mission_id, source, place) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [user, i.kind, ws?.id ?? null, own ? "growth" : i.studio ?? null, i.missionId ?? null, source, n.p + 1], c); });
  };
  switch (op) {
    case "add": await add(b); break;
    case "usual": { if (await q1(`SELECT 1 FROM glance_tiles WHERE user_id=$1`, [user])) break; const w = z.object({ workspaceId: Id, studio: z.enum(["growth", "business"]).nullish() }).parse(b), at = { workspaceId: w.workspaceId, studio: w.studio }; for (const t of [{ kind: "morning", ...at }, { kind: "activity", ...at }, { kind: "growth", ...((await careerRow(user)) ? { source: "career" } : { ...at, source: "path" }) }, { kind: "voice", ...at }]) await add(t); break; }
    case "set": { const i = z.object({ id: Id, size: Size.optional(), privacy: Privacy.optional() }).parse(b); if (!(await q1(`UPDATE glance_tiles SET size=COALESCE($3,size), privacy=COALESCE($4,privacy) WHERE user_id=$1 AND id=$2 RETURNING id`, [user, i.id, i.size ?? null, i.privacy ?? null]))) throw notFound("Tile"); break; }
    case "up": { const i = Id.parse(b.id), rows = await q<{ id: string }>(`SELECT id FROM glance_tiles WHERE user_id=$1 ORDER BY place, created_at`, [user]), n = rows.findIndex((r) => r.id === i); if (n < 0) throw notFound("Tile"); if (n) { const ids = rows.map((r) => r.id); [ids[n - 1], ids[n]] = [ids[n]!, ids[n - 1]!]; await q(`UPDATE glance_tiles g SET place=x.n FROM unnest($2::uuid[]) WITH ORDINALITY x(id, n) WHERE g.id=x.id AND g.user_id=$1`, [user, ids]); } break; }
    case "remove": if (!(await q1(`DELETE FROM glance_tiles WHERE user_id=$1 AND id=$2 RETURNING id`, [user, Id.parse(b.id)]))) throw notFound("Tile"); break;
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
  return glance(user);
}
