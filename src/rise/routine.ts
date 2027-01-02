import { DateTime, IANAZone } from "luxon";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { q, q1, tx, type Queryable } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { studiosOn } from "@/domain/studios";
import { DeviceInput, pushTo } from "@/ops/push";
import { TOPICS, type Focus } from "./brief";
import { inQuiet, LATE_MINUTES, MAX_SNOOZES, nextAt, type Times } from "./schedule";

/** One routine per person. It rings the person themselves, never a customer, and it does nothing else: it changes no mission and no campaign. */
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time"), Zone = z.string().max(60).refine((v) => IANAZone.isValidZone(v), "Unknown time zone");
export const RoutineInput = z.object({
  days: z.array(z.number().int().min(1).max(7)).min(1, "Choose at least one day").max(7).transform((d) => [...new Set(d)].sort()), wakeAt: Time, checkinAt: Time.nullable().default(null), eveningAt: Time.nullable(), timezone: Zone, travel: z.enum(["stay", "follow"]), speak: z.boolean(), voice: z.string().max(200).nullable(), lang: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).max(12),
  rate: z.number().min(0.5).max(1.5), volume: z.number().int().min(0).max(100), snooze: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30)]), quietFrom: Time, quietTo: Time, topics: z.array(z.enum(Object.keys(TOPICS) as [keyof typeof TOPICS])).min(1, "Choose at least one topic"),
}).strict();
type Row = Times & { checkin_at: string | null; id: string; user_id: string; workspace_id: string; active: boolean; travel: "stay" | "follow"; speak: boolean; voice: string | null; lang: string; rate: string; volume: number; snooze: number; quiet_from: string; quiet_to: string; topics: string[] };
export type Routine = z.infer<typeof RoutineInput> & { id: string; active: boolean; workspaceId: string };
const hm = (t: string) => t.slice(0, 5);
export const routineRow = (userId: string, c?: Queryable) => q1<Row>(`SELECT * FROM rise_routines WHERE user_id=$1`, [userId], c);
const shape = (r: Row): Routine => ({ id: r.id, active: r.active, workspaceId: r.workspace_id, days: r.days, wakeAt: hm(r.wake_at), checkinAt: r.checkin_at && hm(r.checkin_at), eveningAt: r.evening_at && hm(r.evening_at), timezone: r.timezone, travel: r.travel, speak: r.speak, voice: r.voice, lang: r.lang, rate: Number(r.rate), volume: r.volume, snooze: r.snooze as 10, quietFrom: hm(r.quiet_from), quietTo: hm(r.quiet_to), topics: r.topics as Routine["topics"] });

/** Makes sure that each part of a running routine has exactly one next moment. Safe to repeat: the database allows each moment once. */
async function plan(r: Row, now: Date, c?: Queryable) {
  for (const [kind, time] of [["morning", r.wake_at], ["checkin", r.checkin_at], ["evening", r.evening_at]] as const) {
    if (!time || !r.active || (await q1(`SELECT 1 FROM rise_occurrences WHERE user_id=$1 AND kind=$2 AND status IN ('planned','snoozed')`, [r.user_id, kind], c))) continue;
    // One that was skipped or has rung already is passed over, also when it lies ahead.
    const last = await q1<{ due_at: Date }>(`SELECT due_at FROM rise_occurrences WHERE user_id=$1 AND kind=$2 AND status<>'cancelled' AND due_at > $3 ORDER BY due_at DESC LIMIT 1`, [r.user_id, kind, now], c), at = nextAt(r.days, time, r.timezone, last?.due_at ?? now);
    await q(`INSERT INTO rise_occurrences(user_id, workspace_id, kind, due_at, ring_at) VALUES ($1,$2,$3,$4,$4) ON CONFLICT DO NOTHING`, [r.user_id, r.workspace_id, kind, at], c);
  }
}
/** One at a time for one person: two at the same moment would plan the day after as well. */
const planAlone = (userId: string, now: Date) => tx(async (c) => { const r = await q1<Row>(`SELECT * FROM rise_routines WHERE user_id=$1 FOR UPDATE`, [userId], c); if (r) await plan(r, now, c); });
const drop = (userId: string, c?: Queryable) => q(`UPDATE rise_occurrences SET status='cancelled' WHERE user_id=$1 AND kind<>'reminder' AND status IN ('planned','snoozed')`, [userId], c);

export async function saveRoutine(ws: { id: string }, userId: string, raw: unknown, now = new Date()) {
  const i = RoutineInput.parse(raw);
  await tx(async (c) => {
    await q(`SELECT 1 FROM users WHERE id=$1 FOR UPDATE`, [userId], c);
    const r = (await q1<Row>(`INSERT INTO rise_routines(user_id, workspace_id, days, wake_at, evening_at, timezone, travel, speak, voice, lang, rate, volume, snooze, quiet_from, quiet_to, topics, checkin_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      ON CONFLICT (user_id) DO UPDATE SET workspace_id=$2, active=true, days=$3, wake_at=$4, evening_at=$5, timezone=$6, travel=$7, speak=$8, voice=$9, lang=$10, rate=$11, volume=$12, snooze=$13, quiet_from=$14, quiet_to=$15, topics=$16, checkin_at=$17, updated_at=now() RETURNING *`, [userId, ws.id, i.days, i.wakeAt, i.eveningAt, i.timezone, i.travel, i.speak, i.voice, i.lang, i.rate, i.volume, i.snooze, i.quietFrom, i.quietTo, i.topics, i.checkinAt], c))!;
    await drop(userId, c); await plan(r, now, c);
  });
  await audit({ workspaceId: ws.id, actor: `user:${userId}`, action: "rise.saved" });
}
/** Pausing takes back what was planned. Campaigns, missions and reminders the person set one by one are not touched. */
export async function pauseRoutine(userId: string, on: boolean, now = new Date()) {
  await tx(async (c) => { const r = await q1<Row>(`UPDATE rise_routines SET active=$2, updated_at=now() WHERE user_id=$1 RETURNING *`, [userId, on], c); if (!r) throw notFound("Routine"); await drop(userId, c); if (on) await plan(r, now, c); });
  const r = (await routineRow(userId))!; await audit({ workspaceId: r.workspace_id, actor: `user:${userId}`, action: on ? "rise.resumed" : "rise.paused" });
}
export const forgetRoutine = (userId: string) => tx(async (c) => { for (const t of ["rise_turns", "rise_tasks", "rise_coach", "rise_entries", "rise_occurrences", "rise_devices", "rise_routines"]) await q(`DELETE FROM ${t} WHERE user_id=$1`, [userId], c); });
/** Where the phone is now. Only a routine that follows the phone changes. */
export async function phoneIn(userId: string, zone: string, now = new Date()) {
  const tz = Zone.parse(zone); return tx(async (c) => { const r = await q1<Row>(`UPDATE rise_routines SET timezone=$2, updated_at=now() WHERE user_id=$1 AND travel='follow' AND timezone<>$2 RETURNING *`, [userId, tz], c); if (r) { await drop(userId, c); await plan(r, now, c); } return { moved: Boolean(r) }; });
}
export async function nextOnly(userId: string, id: string, minutes: number | null, now = new Date()) {
  const r = await q1(minutes === null ? `UPDATE rise_occurrences SET status='dismissed', answered_at=now() WHERE id=$2 AND user_id=$1 AND status IN ('planned','snoozed') AND $3::int IS NULL AND $4::timestamptz IS NOT NULL RETURNING 1` : `UPDATE rise_occurrences SET ring_at=ring_at + make_interval(mins => $3) WHERE id=$2 AND user_id=$1 AND status='planned' AND ring_at + make_interval(mins => $3) > $4 AND abs(extract(epoch FROM ring_at + make_interval(mins => $3) - due_at)) <= 10800 RETURNING 1`, [userId, id, minutes, now]);
  if (!r) throw new AppError("PASSED", "That one can no longer be changed that way", 409); await planAlone(userId, now);
}

export type Occurrence = { id: string; kind: "morning" | "checkin" | "evening" | "reminder"; workspaceId: string; at: string; text: string | null; status: string; delivery: string | null; snoozes: number };
const occ = `id, kind, workspace_id "workspaceId", ring_at at, text, status, delivery, snoozes`, out = (o: Omit<Occurrence, "at"> & { at: Date }): Occurrence => ({ ...o, at: o.at.toISOString() });
export async function riseView(userId: string, now = new Date()) {
  const [r, next, recent, device] = await Promise.all([routineRow(userId),
    q<Omit<Occurrence, "at"> & { at: Date }>(`SELECT ${occ} FROM rise_occurrences WHERE user_id=$1 AND status IN ('planned','snoozed') ORDER BY ring_at LIMIT 30`, [userId]),
    q<Omit<Occurrence, "at"> & { at: Date }>(`SELECT ${occ} FROM rise_occurrences WHERE user_id=$1 AND status IN ('sent','missed') AND ring_at > $2::timestamptz - interval '18 hours' AND ring_at <= $2 ORDER BY ring_at DESC LIMIT 10`, [userId, now]),
    q1<{ label: string; endpoint: string }>(`SELECT label, endpoint FROM rise_devices WHERE user_id=$1`, [userId])]);
  return { routine: r ? shape(r) : null, next: next.map(out), recent: recent.map(out), device: device ?? null };
}

export async function addReminder(ws: { id: string }, userId: string, text: string, at: Date, now = new Date()) {
  if (at <= now || at.getTime() - now.getTime() > 366 * 86400_000) throw new AppError("TIME", "Choose a time that is still to come", 422);
  if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM rise_occurrences WHERE user_id=$1 AND kind='reminder' AND status IN ('planned','snoozed')`, [userId]))!.n >= 30) throw new AppError("TOO_MANY", "You already have 30 reminders. Remove one first.", 422);
  return (await q1<{ id: string; at: Date }>(`INSERT INTO rise_occurrences(user_id, workspace_id, kind, due_at, ring_at, text) VALUES ($1,$2,'reminder',$3,$3,$4) RETURNING id, ring_at at`, [userId, ws.id, at, text.slice(0, 300)]))!;
}
export const moveReminder = (userId: string, id: string | null, at: Date) => q1<{ id: string; text: string; at: Date }>(`UPDATE rise_occurrences SET due_at=$3, ring_at=$3, status='planned', snoozes=0 WHERE id=(SELECT id FROM rise_occurrences WHERE user_id=$1 AND kind='reminder' AND status IN ('planned','snoozed') AND ($2::uuid IS NULL OR id=$2) ORDER BY created_at DESC LIMIT 1) RETURNING id, text, ring_at at`, [userId, id, at]);

/** Snooze, or an end to it. Only for something that has rung, or that an open page is about to ring. */
export async function answer(userId: string, id: string, what: "snooze" | "dismiss" | "done", now = new Date()) {
  if (what !== "snooze") { await q(`UPDATE rise_occurrences SET status=$3, answered_at=now() WHERE id=$2 AND user_id=$1 AND status IN ('sent','missed','snoozed')`, [userId, id, what === "done" ? "done" : "dismissed"]); return { at: null }; }
  const r = await q1<{ at: Date }>(`UPDATE rise_occurrences o SET status='snoozed', snoozes=snoozes+1, ring_at=date_trunc('minute', $3::timestamptz) + make_interval(mins => COALESCE((SELECT snooze FROM rise_routines WHERE user_id=$1), 10)) WHERE id=$2 AND user_id=$1 AND status IN ('sent','missed') AND snoozes < ${MAX_SNOOZES} RETURNING ring_at at`, [userId, id, now]);
  if (!r) { const s = await q1<{ status: string; at: Date; snoozes: number }>(`SELECT status, ring_at at, snoozes FROM rise_occurrences WHERE id=$2 AND user_id=$1`, [userId, id]); if (!s) throw notFound("Alarm"); if (s.status === "snoozed") return { at: s.at.toISOString() }; throw new AppError("NO_SNOOZE", s.snoozes >= MAX_SNOOZES ? `It can be put off ${MAX_SNOOZES} times` : "This alarm is already off", 409); }
  return { at: r.at.toISOString() };
}
/** An open page asks before it makes a sound, so that one moment rings once. */
export async function rangHere(userId: string, id: string, now = new Date()) {
  if (await q1(`UPDATE rise_occurrences SET status='sent', sent_at=$3, delivery='page' WHERE id=$2 AND user_id=$1 AND status IN ('planned','snoozed') AND ring_at <= $3::timestamptz + interval '5 seconds' AND ring_at > $3::timestamptz - make_interval(mins => ${LATE_MINUTES}) RETURNING 1`, [userId, id, now])) return { ring: true };
  // The worker was first: the phone has its message, and the open page may still play the tone that goes with it.
  return { ring: Boolean(await q1(`UPDATE rise_occurrences SET delivery='page' WHERE id=$2 AND user_id=$1 AND status='sent' AND delivery<>'page' AND sent_at > $3::timestamptz - interval '2 minutes' RETURNING 1`, [userId, id, now])) };
}
export const keepFocus = (userId: string, id: string, focus: Focus | null) => q(`UPDATE rise_occurrences SET focus=$3 WHERE id=$2 AND user_id=$1 AND kind='morning'`, [userId, id, focus ? JSON.stringify(focus) : null]);

/** The phone that rings. Choosing another one replaces it, so that two phones never ring for the same moment. */
export async function useDevice(userId: string, raw: unknown, label: string) {
  const d = DeviceInput.parse(raw);
  await tx(async (c) => { await q(`DELETE FROM rise_devices WHERE endpoint=$1 OR user_id=$2`, [d.endpoint, userId], c); await q(`INSERT INTO rise_devices(user_id, endpoint, p256dh, auth, label) VALUES ($1,$2,$3,$4,$5)`, [userId, d.endpoint, d.p256dh, d.auth, label.replace(/[^\p{L}\p{N} ·.-]/gu, "").slice(0, 60) || "This phone"], c); });
}
const AAD = "rise:answer";
/** Lets the two buttons on a locked phone say "later" or "off" without signing in. It opens nothing and is good for an hour. */
export const answerKey = (userId: string, id: string, now = Date.now()) => encryptSecret(JSON.stringify([userId, id, now + 3600_000]), AAD).ciphertext;
export async function answerWithKey(key: string, what: "snooze" | "dismiss", now = new Date()) {
  let v: [string, string, number]; try { v = JSON.parse(decryptSecret(key, AAD)) as typeof v; } catch { throw notFound("Alarm"); }
  if (v[2] < now.getTime()) throw new AppError("EXPIRED", "This alarm is over", 410); return answer(v[0], v[1], what, now);
}
/** What a locked phone may show: never a figure, a name or the person's own words. */
export const lockText = (kind: Occurrence["kind"]) => ({ morning: "Good morning. Your coach is ready to talk.", checkin: "Time for a short check-in.", evening: "Ready for a short check-in?", reminder: "You asked for a reminder. Open to read it." })[kind];
type Send = typeof pushTo;
async function ring(o: { id: string; user_id: string; kind: Occurrence["kind"] }, silent: boolean, now: Date, send: Send): Promise<"phone" | "none"> {
  const d = await q1<{ endpoint: string; p256dh: string; auth: string }>(`SELECT endpoint, p256dh, auth FROM rise_devices WHERE user_id=$1`, [o.user_id]); if (!d) return "none";
  const r = await send(d, { title: "TorchRise", body: silent ? "You have something waiting from earlier." : lockText(o.kind), url: `/rise?o=${o.id}`, tag: `rise-${o.id}`, silent, alarm: !silent, until: now.getTime() + LATE_MINUTES * 60_000, answer: answerKey(o.user_id, o.id, now.getTime()) }, fetch, silent ? 6 * 3600 : LATE_MINUTES * 60).catch(() => "failed" as const);
  if (r === "gone") await q(`DELETE FROM rise_devices WHERE endpoint=$1`, [d.endpoint]); return r === "ok" ? "phone" : "none";
}
/** Every minute. Each moment is claimed in the database before anything is sent, so a second worker or a retry cannot ring it again. */
export async function riseTick(o: { now?: Date; send?: Send } = {}) {
  const now = o.now ?? new Date(), send = o.send ?? pushTo; if (!(await studiosOn())) return 0;
  // Someone who left the brand, or may now see only their own chats, gets no more mornings about it.
  await q(`UPDATE rise_occurrences o SET status='cancelled' WHERE status IN ('planned','snoozed') AND NOT EXISTS (SELECT 1 FROM workspace_members m JOIN users u ON u.id=m.user_id JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=o.user_id AND m.workspace_id=o.workspace_id AND m.role<>'staff' AND u.disabled_at IS NULL AND w.status='ACTIVE')`);
  let n = 0;
  for (const x of await q<{ id: string; user_id: string; workspace_id: string; kind: Occurrence["kind"]; ring_at: Date; quiet: boolean }>(`WITH due AS (SELECT o.id FROM rise_occurrences o WHERE o.status IN ('planned','snoozed') AND o.ring_at <= $1 ORDER BY o.ring_at LIMIT 500 FOR UPDATE SKIP LOCKED)
      UPDATE rise_occurrences o SET status=CASE WHEN o.ring_at < $1::timestamptz - make_interval(mins => ${LATE_MINUTES}) THEN 'missed' ELSE 'sent' END, sent_at=$1, delivery='none' FROM due WHERE o.id=due.id RETURNING o.id, o.user_id, o.workspace_id, o.kind, o.ring_at, o.status='missed' quiet`, [now])) {
    const r = await routineRow(x.user_id), age = now.getTime() - x.ring_at.getTime(), hush = x.quiet || (x.kind !== "morning" && Boolean(r) && inQuiet(now, r!.timezone, r!.quiet_from, r!.quiet_to));
    try {
      const to = age > 6 * 3600_000 ? "none" : await ring(x, hush, now, send); n++; await q(`UPDATE rise_occurrences SET delivery=$2 WHERE id=$1 AND delivery='none'`, [x.id, to]);
    } catch (e) { log("warn", "rise ring failed", { id: x.id, err: (e as Error).message }); }
  }
  for (const r of await q<Row>(`SELECT r.* FROM rise_routines r JOIN workspace_members m ON m.user_id=r.user_id AND m.workspace_id=r.workspace_id AND m.role<>'staff' JOIN users u ON u.id=r.user_id AND u.disabled_at IS NULL JOIN workspaces w ON w.id=r.workspace_id AND w.status='ACTIVE' WHERE r.active AND (SELECT count(DISTINCT o.kind) FROM rise_occurrences o WHERE o.user_id=r.user_id AND o.kind<>'reminder' AND o.status IN ('planned','snoozed')) < 1 + (r.evening_at IS NOT NULL)::int + (r.checkin_at IS NOT NULL)::int LIMIT 1000`)) try { await planAlone(r.user_id, now); } catch (e) { log("warn", "rise plan failed", { err: (e as Error).message }); }
  await q(`DELETE FROM rise_occurrences WHERE status NOT IN ('planned','snoozed') AND due_at < $1::timestamptz - interval '60 days'`, [now]);
  // Conversations older than a month go, unless the person keeps them.
  await q(`DELETE FROM rise_turns t WHERE t.created_at < $1::timestamptz - interval '30 days' AND NOT EXISTS (SELECT 1 FROM rise_coach s WHERE s.user_id=t.user_id AND s.keep='always')`, [now]);
  return n;
}
export async function testRing(userId: string, send: Send = pushTo) {
  const d = await q1<{ endpoint: string; p256dh: string; auth: string }>(`SELECT endpoint, p256dh, auth FROM rise_devices WHERE user_id=$1`, [userId]); if (!d) throw new AppError("NO_PHONE", "No phone is chosen yet", 422);
  const r = await send(d, { title: "TorchRise", body: "This is a test. Your alarm will look like this.", url: "/rise", tag: "rise-test", alarm: true }, fetch, 60).catch(() => "failed" as const);
  if (r === "gone") await q(`DELETE FROM rise_devices WHERE endpoint=$1`, [d.endpoint]); if (r !== "ok") throw new AppError("NOT_SENT", r === "gone" ? "This phone no longer accepts messages from Torch. Choose it again." : "The phone's message service did not answer. Try again in a minute.", 502);
}
export const inZone = (d: Date, tz: string) => DateTime.fromJSDate(d, { zone: tz });
