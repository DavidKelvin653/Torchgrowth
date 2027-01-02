import { DateTime, IANAZone } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, conflict, forbidden, notFound } from "@/lib/errors";
import { clean, Id, LEADER, NOT_BLOCKED, row, s, type Member } from "./base";
import { screen, warns } from "./rules";

/**
 * Small groups of members who learn or work together. The installation's owner reads each new group first. What is said in it is for its members only.
 * Nobody is told outside Torch, and how to get to a meeting is given only to people who said they come.
 */
export type State = "waiting" | "open" | "refused" | "suspended" | "closed";
export type Group = { id: string; name: string; about: string; rules: string; ask: boolean; state: State; held: string[]; decided_why: string | null; people: number; mine: "in" | "asked" | null; leads: boolean };
export type Meeting = { id: string; group_id: string; title: string; body: string; starts_at: string; place: string; cost: string; how: string | null; seats: number | null; state: "waiting" | "open" | "refused" | "suspended" | "cancelled"; held: string[]; decided_why: string | null; by: string; mine: boolean; going: boolean; count: number; over: boolean };
export type One = Group & { members: { id: string; name: string; headline: string; lead: boolean }[]; asking: { id: string; name: string; headline: string; skills: string[] }[]; posts: { id: string; by: string; mine: boolean; body: string; created_at: string }[]; events: Meeting[] };

const LIST = `SELECT g.id, g.name, g.about, g.rules, g.ask, g.state, CASE WHEN ${LEADER("g.id")}=$1 THEN g.held ELSE '{}' END held, CASE WHEN ${LEADER("g.id")}=$1 THEN g.decided_why END decided_why, (SELECT count(*)::int FROM network_group_members p WHERE p.group_id=g.id AND p.state='in') people, (SELECT p.state FROM network_group_members p WHERE p.group_id=g.id AND p.member_id=$1 AND p.state<>'out') mine, COALESCE(${LEADER("g.id")}=$1, false) leads FROM network_groups g`;
/** Groups somebody may see: their own, and open ones whose leader neither blocked them nor is blocked. Being put out hides it. */
export async function groupsFor(me: Member, one: string | null, events: boolean, now = new Date()): Promise<{ groups: Group[]; one: One | null }> {
  if (me.suspended_at) return { groups: [], one: null };
  const groups = await q<Group>(`${LIST} WHERE NOT EXISTS (SELECT 1 FROM network_group_members p WHERE p.group_id=g.id AND p.member_id=$1 AND p.state='out') AND (EXISTS (SELECT 1 FROM network_group_members p WHERE p.group_id=g.id AND p.member_id=$1 AND p.state='in') OR (g.state='open' AND ${LEADER("g.id")} IS NOT NULL AND ${NOT_BLOCKED("$1", LEADER("g.id"))})) ORDER BY g.created_at DESC LIMIT 200`, [me.id]);
  const g = groups.find((x) => x.id === one); if (!g || g.mine !== "in") return { groups, one: null };
  const [members, asking, posts, meets] = await Promise.all([
    q<One["members"][number]>(`SELECT m.id, m.name, m.headline, m.id=${LEADER("$2")} lead FROM network_group_members p JOIN network_members m ON m.id=p.member_id WHERE p.group_id=$2 AND p.state='in' AND m.suspended_at IS NULL AND ${NOT_BLOCKED("$1", "m.id")} ORDER BY p.joined_at LIMIT 300`, [me.id, g.id]),
    g.leads ? q<One["asking"][number]>(`SELECT m.id, m.name, m.headline, m.skills FROM network_group_members p JOIN network_members m ON m.id=p.member_id WHERE p.group_id=$2 AND p.state='asked' AND m.suspended_at IS NULL AND ${NOT_BLOCKED("$1", "m.id")} ORDER BY p.joined_at LIMIT 100`, [me.id, g.id]) : [],
    q<One["posts"][number]>(`SELECT p.id, m.name "by", p.member_id=$1 mine, p.body, p.created_at::text FROM network_posts p JOIN network_members m ON m.id=p.member_id WHERE p.group_id=$2 AND p.hidden_at IS NULL AND m.suspended_at IS NULL AND ${NOT_BLOCKED("$1", "m.id")} ORDER BY p.created_at DESC LIMIT 50`, [me.id, g.id]),
    events ? q<Meeting>(`SELECT e.id, e.group_id, e.title, e.body, e.starts_at::text, e.place, e.cost, CASE WHEN e.member_id=$1 OR (e.state='open' AND n.event_id IS NOT NULL) THEN e.how END how, e.seats, e.state, CASE WHEN e.member_id=$1 THEN e.held ELSE '{}' END held, CASE WHEN e.member_id=$1 THEN e.decided_why END decided_why, m.name "by", e.member_id=$1 mine, n.event_id IS NOT NULL going, (SELECT count(*)::int FROM network_goers x WHERE x.event_id=e.id) count, e.starts_at < $3 "over"
      FROM network_events e JOIN network_members m ON m.id=e.member_id LEFT JOIN network_goers n ON n.event_id=e.id AND n.member_id=$1 WHERE e.group_id=$2 AND (e.state IN ('open','cancelled') OR e.member_id=$1) AND m.suspended_at IS NULL AND ${NOT_BLOCKED("$1", "m.id")} AND e.starts_at > $3::timestamptz - interval '30 days' ORDER BY (e.starts_at < $3), e.starts_at LIMIT 50`, [me.id, g.id, now]) : []]);
  return { groups, one: { ...g, members, asking, posts, events: meets } };
}

const GroupIn = z.object({ id: Id.optional(), name: clean(80).min(1, "Give it a name"), about: clean(800).min(1, "Say what it is for"), rules: clean(800).default(""), ask: z.boolean().default(true) }).strict();
const EventIn = z.object({ groupId: Id, id: Id.optional(), title: clean(120).min(1, "Give it a title"), body: clean(2000).default(""), starts: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, "Choose a day and a time"), zone: z.string().max(60).refine((z) => IANAZone.isValidZone(z), "Unknown time zone"), place: clean(120).default(""), cost: clean(160).default(""), how: s(500).default(""), seats: z.number().int().min(2).max(500).nullable().default(null) }).strict();

export async function groupOp(user: string, op: string, b: Record<string, unknown>, now = new Date()): Promise<{ ok: true; id?: string; state?: string }> {
  return tx(async (c) => {
    const me = await row(user, c), done = { ok: true as const }; if (!me) throw notFound("Member");
    if (op === "group.leave") { const id = Id.parse(b.id); await q(`SELECT 1 FROM network_groups WHERE id=$1 FOR UPDATE`, [id], c); await q(`DELETE FROM network_goers WHERE member_id=$1 AND event_id IN (SELECT id FROM network_events WHERE group_id=$2)`, [me.id, id], c); await q(`UPDATE network_events SET state='cancelled' WHERE member_id=$1 AND group_id=$2 AND state IN ('waiting','open') AND starts_at > $3`, [me.id, id, now], c); await q(`DELETE FROM network_group_members WHERE group_id=$2 AND member_id=$1 AND state<>'out'`, [me.id, id], c); await empty(c); return done; }
    if (me.suspended_at) throw forbidden("You cannot use the network now");
    /** The group as this person stands in it. Somebody outside learns only that there is nothing. */
    const at = async (id: unknown, need: "in" | "lead") => { const g = await q1<{ id: string; state: State; lead: boolean }>(`SELECT g.id, g.state, COALESCE(${LEADER("g.id")}=$1, false) lead FROM network_groups g JOIN network_group_members p ON p.group_id=g.id AND p.member_id=$1 AND p.state='in' WHERE g.id=$2 FOR UPDATE OF g`, [me.id, Id.parse(id)], c); if (!g) throw notFound("Group"); if (need === "lead" && !g.lead) throw forbidden("Only the one who leads the group can do this"); return g; };
    const running = (g: { state: State }) => { if (g.state !== "open") throw conflict("NOT_OPEN", "This group is not open"); };
    switch (op) {
      case "group.save": {
        const i = GroupIn.parse(b), held = warns([i.name, i.about, i.rules].join("\n"));
        if (i.id) { const g = await at(i.id, "lead"); if (g.state === "suspended" || g.state === "closed") throw conflict("SUSPENDED", "This group cannot be changed"); const state = held.length || g.state !== "open" ? "waiting" : "open"; await q(`UPDATE network_groups SET name=$2, about=$3, rules=$4, ask=$5, state=$6, held=$7, decided_why=NULL, updated_at=now() WHERE id=$1`, [g.id, i.name, i.about, i.rules, i.ask, state, held], c); return { ...done, id: g.id, state }; }
        if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM network_group_members p JOIN network_groups g ON g.id=p.group_id WHERE p.member_id=$1 AND p.founder AND g.state IN ('waiting','open')`, [me.id], c))!.n >= 3) throw conflict("LIMIT", "Three groups of your own are the most. Close one first.");
        const g = (await q1<{ id: string }>(`INSERT INTO network_groups(name, about, rules, ask, held) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [i.name, i.about, i.rules, i.ask, held], c))!; await q(`INSERT INTO network_group_members(group_id, member_id, state, founder) VALUES ($1,$2,'in',true)`, [g.id, me.id], c); return { ...done, id: g.id, state: "waiting" };
      }
      case "group.join": {
        const id = Id.parse(b.id), g = await q1<{ ask: boolean }>(`SELECT g.ask FROM network_groups g WHERE g.id=$2 AND g.state='open' AND ${LEADER("g.id")} IS NOT NULL AND ${NOT_BLOCKED("$1", LEADER("g.id"))} AND NOT EXISTS (SELECT 1 FROM network_group_members p WHERE p.group_id=g.id AND p.member_id=$1 AND p.state='out') FOR UPDATE OF g`, [me.id, id], c); if (!g) throw notFound("Group");
        const n = (await q1<{ here: number; mine: number }>(`SELECT (SELECT count(*) FROM network_group_members WHERE group_id=$2 AND state='in')::int here, (SELECT count(*) FROM network_group_members WHERE member_id=$1 AND state<>'out')::int mine`, [me.id, id], c))!; if (n.here >= 200) throw conflict("FULL", "This group is full"); if (n.mine >= 20) throw conflict("LIMIT", "Twenty groups are the most. Leave one first.");
        await q(`INSERT INTO network_group_members(group_id, member_id, state) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [id, me.id, g.ask ? "asked" : "in"], c); return { ...done, state: g.ask ? "asked" : "in" };
      }
      case "group.answer": { const i = z.object({ id: Id, memberId: Id, yes: z.boolean() }).strict().parse(b), g = await at(i.id, "lead"); if (i.yes) running(g); if (!(await q1(`UPDATE network_group_members SET state=$3, joined_at=now() WHERE group_id=$1 AND member_id=$2 AND state='asked' RETURNING 1`, [g.id, i.memberId, i.yes ? "in" : "out"], c))) throw notFound("Member"); return done; }
      case "group.out": { const i = z.object({ id: Id, memberId: Id }).strict().parse(b), g = await at(i.id, "lead"); if (i.memberId === me.id) throw conflict("SELF", "Leave the group instead"); if (!(await q1(`UPDATE network_group_members SET state='out', founder=false WHERE group_id=$1 AND member_id=$2 AND state='in' RETURNING 1`, [g.id, i.memberId], c))) throw notFound("Member"); await q(`DELETE FROM network_goers WHERE member_id=$1 AND event_id IN (SELECT id FROM network_events WHERE group_id=$2)`, [i.memberId, g.id], c); await q(`UPDATE network_events SET state='cancelled' WHERE member_id=$1 AND group_id=$2 AND state IN ('waiting','open') AND starts_at > $3`, [i.memberId, g.id, now], c); return done; }
      case "group.close": { const g = await at(b.id, "lead"); if (g.state === "suspended") throw conflict("SUSPENDED", "This was taken down"); await q(`UPDATE network_groups SET state='closed', updated_at=now() WHERE id=$1`, [g.id], c); await q(`UPDATE network_events SET state='cancelled' WHERE group_id=$1 AND state IN ('waiting','open') AND starts_at > $2`, [g.id, now], c); return done; }
      case "post.add": {
        const i = z.object({ id: Id, body: clean(2000).min(1, "Write something first") }).strict().parse(b); running(await at(i.id, "in")); const w = warns(i.body); if (w.length) throw new AppError("NOT_HERE", `${w[0]} That cannot be written in a group.`, 422);
        if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM network_posts WHERE member_id=$1 AND created_at > now() - interval '1 day'`, [me.id], c))!.n >= 30) throw new AppError("SLOW_DOWN", "Thirty posts in a day are the most", 429); await q(`INSERT INTO network_posts(group_id, member_id, body) VALUES ($1,$2,$3)`, [i.id, me.id, i.body], c); return done;
      }
      case "post.remove": if (!(await q1(`DELETE FROM network_posts p WHERE p.id=$2 AND (p.member_id=$1 OR ${LEADER("p.group_id")}=$1) RETURNING 1`, [me.id, Id.parse(b.id)], c))) throw notFound("Post"); return done;
      case "event.save": {
        const i = EventIn.parse(b), at0 = DateTime.fromISO(i.starts, { zone: i.zone }); running(await at(i.groupId, "in")); if (!at0.isValid || at0.toJSDate() <= now || at0.toJSDate() > DateTime.fromJSDate(now).plus({ days: 180 }).toJSDate()) throw new AppError("DATE", "Choose a time within the next 180 days", 422);
        const held = screen({ kind: "collaboration", title: i.title, body: i.body, pay: "unpaid", pay_note: i.cost, timing: "", place: i.place, eligible: "", skills: [], closes_on: "" }), v = [i.title, i.body, at0.toJSDate(), i.place, i.cost, i.how, i.seats];
        if (i.id) { const e = await q1<{ state: string }>(`SELECT state FROM network_events WHERE id=$1 AND group_id=$2 AND member_id=$3 FOR UPDATE`, [i.id, i.groupId, me.id], c); if (!e) throw notFound("Meeting"); if (e.state === "suspended" || e.state === "cancelled") throw conflict("SUSPENDED", "This cannot be changed any more"); const state = held.length || e.state !== "open" ? "waiting" : "open"; await q(`UPDATE network_events SET title=$2, body=$3, starts_at=$4, place=$5, cost=$6, how=$7, seats=$8, state=$9, held=$10, decided_why=NULL WHERE id=$1`, [i.id, ...v, state, held], c); return { ...done, state }; }
        if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM network_events WHERE member_id=$1 AND group_id=$2 AND state IN ('waiting','open') AND starts_at > $3`, [me.id, i.groupId, now], c))!.n >= 5) throw conflict("LIMIT", "Five planned meetings are the most"); const state = held.length ? "waiting" : "open"; await q(`INSERT INTO network_events(title, body, starts_at, place, cost, how, seats, state, held, group_id, member_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [...v, state, held, i.groupId, me.id], c); return { ...done, state };
      }
      case "event.cancel": if (!(await q1(`UPDATE network_events SET state='cancelled' WHERE id=$2 AND member_id=$1 AND state IN ('waiting','open') RETURNING 1`, [me.id, Id.parse(b.id)], c))) throw notFound("Meeting"); return done;
      case "event.go": {
        const i = z.object({ id: Id, go: z.boolean() }).strict().parse(b); if (!i.go) { await q(`DELETE FROM network_goers WHERE event_id=$1 AND member_id=$2`, [i.id, me.id], c); return done; }
        // The row is held, so two people cannot take the last seat.
        const e = await q1<{ seats: number | null }>(`SELECT e.seats FROM network_events e JOIN network_groups g ON g.id=e.group_id AND g.state='open' JOIN network_group_members p ON p.group_id=g.id AND p.member_id=$1 AND p.state='in' JOIN network_members m ON m.id=e.member_id WHERE e.id=$2 AND e.state='open' AND e.starts_at > $3 AND m.suspended_at IS NULL AND ${NOT_BLOCKED("$1", "e.member_id")} FOR UPDATE OF e`, [me.id, i.id, now], c); if (!e) throw notFound("Meeting");
        if (e.seats && (await q1<{ n: number }>(`SELECT count(*)::int n FROM network_goers WHERE event_id=$1 AND member_id<>$2`, [i.id, me.id], c))!.n >= e.seats) throw conflict("FULL", "All places are taken"); await q(`INSERT INTO network_goers(event_id, member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [i.id, me.id], c); return done;
      }
      default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
    }
  });
}
/** A group that nobody is in any more goes, with everything in it. */
const empty = (c: PoolClient) => q(`DELETE FROM network_groups g WHERE NOT EXISTS (SELECT 1 FROM network_group_members p WHERE p.group_id=g.id AND p.state='in')`, [], c);
/** Part of leaving the network: everything this person wrote or joined. A group they led goes on with whoever is in it longest. */
export async function leaveAll(c: PoolClient, me: string) {
  for (const t of ["network_posts", "network_events", "network_goers"]) await q(`DELETE FROM ${t} WHERE member_id=$1`, [me], c); await q(`DELETE FROM network_group_members WHERE member_id=$1 AND state<>'out'`, [me], c); await empty(c);
}
