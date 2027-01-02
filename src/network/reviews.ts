import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, conflict, forbidden, notFound } from "@/lib/errors";
import { clean, day, Id, NOT_BLOCKED, row, s, words, type Member } from "./base";

/**
 * A skill that another member looked at. Torch itself certifies nothing: it says who looked, at what, when and until when.
 * Reviewers offer themselves and the installation's owner lets them. Nobody reviews themselves, somebody they were introduced to, or somebody either of them blocked.
 */
export type Checked = { skill: string; by: string; looked: string; on: string; until: string };
export type Review = { id: string; skill: string; state: "asked" | "yes" | "no" | "revoked" | "withdrawn"; by: string | null; looked: string | null; why: string | null; on: string | null; until: string | null; over: boolean; objection: string | null; settled: string | null };
export type Skills = { can: string[]; mine: Review[]; me: { skills: string[]; state: "offered" | "active" | "refused" | "stopped" } | null; todo: { id: string; name: string; skill: string; proof: string; created_at: string }[] };
const APART = `r.member_id<>v.member_id AND ${NOT_BLOCKED("r.member_id", "v.member_id")} AND NOT EXISTS (SELECT 1 FROM network_intros i WHERE i.state IN ('accepted','ended') AND i.to_contact IS NOT NULL AND LEAST(i.from_id,i.to_id)=LEAST(r.member_id,v.member_id) AND GREATEST(i.from_id,i.to_id)=GREATEST(r.member_id,v.member_id)) AND r.not_by IS DISTINCT FROM v.member_id`;
const NAME = (id: string) => `(SELECT CASE WHEN left_at IS NULL THEN name ELSE 'somebody who left' END FROM network_members WHERE id=${id})`;

/** What others may see of these people: only what holds today, and only for skills they still name. */
export async function checkedOf(ids: string[], now = new Date()): Promise<Map<string, Checked[]>> {
  const out = new Map<string, Checked[]>(); if (!ids.length) return out;
  for (const { member_id, ...x } of await q<Checked & { member_id: string }>(`SELECT DISTINCT ON (r.member_id, lower(r.skill)) r.member_id, r.skill, COALESCE(${NAME("r.reviewer_id")}, 'somebody who left') "by", r.looked, r.decided_at::date::text "on", r.ends_on::text until FROM network_reviews r JOIN network_members m ON m.id=r.member_id WHERE r.member_id=ANY($1) AND r.state='yes' AND r.ends_on >= $2 AND lower(r.skill) IN (SELECT lower(x) FROM unnest(m.skills) x) ORDER BY r.member_id, lower(r.skill), r.decided_at DESC`, [ids, day(now)])) out.set(member_id, [...(out.get(member_id) ?? []), x]);
  return out;
}
export async function skillsFor(me: Member, now = new Date()): Promise<Skills> {
  const [mine, own, can] = await Promise.all([q<Review>(`SELECT r.id, r.skill, r.state, ${NAME("r.reviewer_id")} "by", r.looked, r.why, r.decided_at::date::text "on", r.ends_on::text until, COALESCE(r.ends_on < $2, false) "over", r.objection, r.settled FROM network_reviews r WHERE r.member_id=$1 AND r.state<>'withdrawn' ORDER BY r.created_at DESC LIMIT 50`, [me.id, day(now)]), q1<NonNullable<Skills["me"]>>(`SELECT skills, state FROM network_reviewers WHERE member_id=$1`, [me.id]),
    q<{ skill: string }>(`SELECT DISTINCT ON (lower(x)) x skill FROM network_reviewers v JOIN network_members m ON m.id=v.member_id, unnest(v.skills) x WHERE v.state='active' AND v.member_id<>$1 AND m.suspended_at IS NULL AND m.left_at IS NULL AND ${NOT_BLOCKED("$1", "v.member_id")} ORDER BY lower(x)`, [me.id])]);
  const todo = own?.state === "active" && !me.suspended_at ? await q<Skills["todo"][number]>(`SELECT r.id, m.name, r.skill, r.proof, r.created_at::text FROM network_reviews r JOIN network_reviewers v ON v.member_id=$1 JOIN network_members m ON m.id=r.member_id WHERE r.state='asked' AND m.suspended_at IS NULL AND m.left_at IS NULL AND lower(r.skill) IN (SELECT lower(x) FROM unnest(v.skills) x) AND ${APART} ORDER BY r.created_at LIMIT 50`, [me.id]) : [];
  return { can: can.map((x) => x.skill), mine, me: own, todo };
}

export async function reviewOp(user: string, op: string, b: Record<string, unknown>, now = new Date()) {
  return tx(async (c) => {
    const me = await row(user, c), done = { ok: true as const }; if (!me) throw notFound("Member"); const one = async (sql: string, v: unknown[]) => { if (!(await q1(sql, v, c))) throw notFound("Review"); };
    if (op === "review.withdraw") { await one(`UPDATE network_reviews SET state='withdrawn', proof='Taken back' WHERE id=$2 AND member_id=$1 AND state IN ('asked','yes','no') RETURNING 1`, [me.id, Id.parse(b.id)]); return done; }
    if (op === "review.stop") { await q(`UPDATE network_reviewers SET state='stopped' WHERE member_id=$1 AND state IN ('offered','active')`, [me.id], c); return done; }
    if (me.suspended_at) throw forbidden("You cannot use the network now");
    switch (op) {
      case "review.ask": {
        const i = z.object({ skill: clean(60).min(1, "Which skill?"), proof: s(2000).min(20, "Say what you made, and where it can be seen") }).strict().parse(b); if (!me.skills.some((x) => x.toLowerCase() === i.skill.toLowerCase())) throw new AppError("SKILL", "Add this skill under About me first", 422);
        if (!(await q1(`SELECT 1 FROM network_reviewers v JOIN network_members m ON m.id=v.member_id WHERE v.state='active' AND m.suspended_at IS NULL AND m.left_at IS NULL AND lower($2) IN (SELECT lower(x) FROM unnest(v.skills) x) AND v.member_id<>$1 AND ${NOT_BLOCKED("$1", "v.member_id")} LIMIT 1`, [me.id, i.skill], c))) throw conflict("NOBODY", "Nobody here can look at this skill yet");
        if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM network_reviews WHERE member_id=$1 AND created_at > now() - interval '30 days'`, [me.id], c))!.n >= 5) throw new AppError("SLOW_DOWN", "Five in a month are the most", 429);
        if (!(await q1(`INSERT INTO network_reviews(member_id, skill, proof) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`, [me.id, i.skill, i.proof], c))) throw conflict("ASKED", "This skill is being looked at already"); return done;
      }
      case "review.object": await one(`UPDATE network_reviews SET objection=$3 WHERE id=$2 AND member_id=$1 AND state IN ('no','revoked') AND objection IS NULL RETURNING 1`, [me.id, Id.parse(b.id), s(1000).min(3, "Say what is not right").parse(b.why)]); return done;
      case "review.offer": {
        const i = z.object({ skills: words.refine((x) => x.length > 0, "Which skills?"), why: clean(1000).min(20, "Say what you have done with them") }).strict().parse(b), had = await q1<{ state: string }>(`SELECT state FROM network_reviewers WHERE member_id=$1`, [me.id], c); if (had?.state === "refused") throw conflict("REFUSED", "Your offer was not accepted. Write to support if that is wrong.");
        await q(`INSERT INTO network_reviewers(member_id, skills, why) VALUES ($1,$2,$3) ON CONFLICT (member_id) DO UPDATE SET skills=$2, why=$3, state='offered'`, [me.id, i.skills, i.why], c); return done; // other skills need another yes
      }
      case "review.decide": {
        const i = z.object({ id: Id, yes: z.boolean(), looked: clean(300).min(3, "Say what you looked at"), why: clean(500).default(""), apart: z.literal(true, "Only somebody who gains nothing by it can review") }).strict().parse(b); if (!i.yes && i.why.length < 3) throw new AppError("WHY", "Say what is missing, so that they can work on it", 422);
        const r = await q1<{ id: string }>(`SELECT r.id FROM network_reviews r JOIN network_reviewers v ON v.member_id=$1 AND v.state='active' JOIN network_members m ON m.id=r.member_id WHERE r.id=$2 AND r.state='asked' AND m.suspended_at IS NULL AND m.left_at IS NULL AND lower(r.skill) IN (SELECT lower(x) FROM unnest(v.skills) x) AND ${APART} FOR UPDATE OF r`, [me.id, i.id], c); if (!r) throw notFound("Review");
        await q(`UPDATE network_reviews SET state=$2, reviewer_id=$3, looked=$4, why=$5, decided_at=$6, ends_on=$7 WHERE id=$1`, [r.id, i.yes ? "yes" : "no", me.id, i.looked, i.why || null, now, i.yes ? DateTime.fromJSDate(now, { zone: "utc" }).plus({ years: 1 }).toISODate() : null], c); return done;
      }
      // The one who said yes can take it back, with a reason.
      case "review.revoke": await one(`UPDATE network_reviews SET state='revoked', why=$3, objection=NULL, settled=NULL WHERE id=$2 AND reviewer_id=$1 AND state='yes' RETURNING 1`, [me.id, Id.parse(b.id), clean(500).min(3, "Say why").parse(b.why)]); return done;
      default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
    }
  });
}
export const given = (me: string) => q<{ id: string; name: string; skill: string; on: string }>(`SELECT r.id, m.name, r.skill, r.decided_at::date::text "on" FROM network_reviews r JOIN network_members m ON m.id=r.member_id WHERE r.reviewer_id=$1 AND r.state='yes' AND m.left_at IS NULL ORDER BY r.decided_at DESC LIMIT 50`, [me]);
/** Part of leaving the network. */
export async function forgetReviews(c: PoolClient, me: string) { await q(`DELETE FROM network_reviews WHERE member_id=$1`, [me], c); await q(`UPDATE network_reviewers SET why='Left', state=CASE WHEN state='refused' THEN state ELSE 'stopped' END WHERE member_id=$1`, [me], c); }
