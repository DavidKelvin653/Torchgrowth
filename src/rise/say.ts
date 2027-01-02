import { z } from "zod";
import { DateTime } from "luxon";
import { audit } from "@/lib/audit";
import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { atLeast, type Role } from "@/lib/roles";
import type { Workspace } from "@/lib/workspace";
import { change, view } from "@/path/path";
import { brief, TOPICS, type Point } from "./brief";
import { addReminder, inZone, keepFocus, moveReminder, routineRow } from "./routine";
import { inQuiet } from "./schedule";
import { understand, type Clock } from "./talk";

type Ws = Workspace & { role: Role };
export const SayPending = z.discriminatedUnion("do", [z.object({ do: z.literal("remind"), what: z.string().max(300) }).strict(), z.object({ do: z.literal("move") }).strict(), z.object({ do: z.literal("draft") }).strict()]);
/** Everything a page sends back is only a pointer. What it points at is read again here, with this person's rights. */
export const SayInput = z.object({ text: z.string().trim().min(1).max(1000), topic: z.enum(Object.keys(TOPICS) as [keyof typeof TOPICS]).nullable().default(null), seen: z.array(z.string().max(20)).max(20).default([]), minutes: z.number().int().min(1).max(600).nullable().default(null), pending: SayPending.nullable().default(null), occurrence: z.uuid().nullable().default(null) }).strict();
export type Said = { say: string; topic?: string | null; minutes?: number; pending?: z.infer<typeof SayPending> | null; /** No rule fits. */ unknown?: true; options?: string[]; stop?: true; /** Something was stored. Said only after it was. */ kept?: { label: string; href: string } };

const at12 = (h: number, m: number) => DateTime.fromObject({ hour: h, minute: m }).toFormat(m ? "h:mm a" : "h a").toLowerCase();
/** The moment that was meant, or the two it could be. A bare "nine" is taken only when one of them is near and in the daytime. */
export function momentOf(c: Clock | { inMinutes: number }, tz: string, now: Date): { at: Date } | { either: string[] } {
  if ("inMinutes" in c) return { at: new Date(now.getTime() + c.inMinutes * 60_000) };
  const local = inZone(now, tz), set = (h: number, plus: number) => local.startOf("day").plus({ days: plus }).set({ hour: h, minute: c.m });
  if (!c.bare) { const d = set(c.h, c.day ?? 0); return { at: (c.day === null && d <= local ? set(c.h, 1) : d).toJSDate() }; }
  const a = c.h % 12, b = a + 12;
  if (c.day === 1) return { at: set(a >= 6 ? a : b, 1).toJSDate() };
  const next = [set(a, 0), set(b, 0), set(a, 1), set(b, 1)].filter((d) => d > local && (c.day === null || d.hasSame(local, "day"))).slice(0, 2), [one] = next;
  if (!one) return { either: [] };
  if (one.diff(local, "hours").hours <= 8 && one.hour >= 6 && one.hour < 21) return { at: one.toJSDate() };
  return { either: next.map((d) => `${at12(d.hour, d.minute)} ${d.hasSame(local, "day") ? "today" : "tomorrow"}`) };
}
const spoken = (d: Date, tz: string, now: Date) => { const x = inZone(d, tz), n = inZone(now, tz); return `${at12(x.hour, x.minute)}${x.hasSame(n, "day") ? " today" : x.hasSame(n.plus({ days: 1 }), "day") ? " tomorrow" : ` on ${x.toFormat("d LLLL")}`}`; };
const ASK_TIME = ["In 30 minutes", "9 am tomorrow", "6 pm today"];
const tell = (p: Point) => `${p.say} ${p.topic === "step" ? "" : p.act}`.trim();

/** Three open questions. Fixed wording that leads nobody to an answer, filled with what the person has written down already. */
async function questions(ws: Ws, userId: string, p: Point | null) {
  const d = (await view({ ws: ws.id, user: userId, tz: ws.timezone })).path?.direction, list = p?.topic === "list" ? /“(.+?)”/.exec(p.say)?.[1] : null;
  return list ? [`What made you join the list for ${list}?`, `What would you like to try first with ${list}?`, "How do you do this today, and what is hard about it?"] : p?.topic === "sales" ? ["What made you decide to buy?", "What nearly stopped you?", "What would you like us to offer next?"]
    : d ? [`When did you last have this problem: ${d.problem.replace(/[.?!]+$/, "")}?`, "What did you do about it, and what did it cost you?", "What would a good solution do for you first?"] : ["What is the hardest part of your week at work?", "How do you deal with it now?", "What have you already tried or paid for?"];
}
const keep = async (ws: Ws, userId: string, kind: "draft" | "evening", text: string, ref: unknown = null) => (await q1<{ id: string }>(`INSERT INTO rise_entries(user_id, workspace_id, kind, text, ref) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [userId, ws.id, kind, text.slice(0, 4000), ref ? JSON.stringify(ref) : null]))!;
const DRAFTS = { label: "Your drafts", href: "#notes" };

export async function say(ws: Ws, userId: string, raw: unknown, now = new Date()): Promise<Said> {
  const i = SayInput.parse(raw), routine = await routineRow(userId), tz = routine?.timezone ?? ws.timezone;
  let h = understand(i.text); const b = await brief(ws, userId, routine?.workspace_id === ws.id ? routine.topics : undefined, now), p = b.points.find((x) => x.topic === i.topic) ?? null;
  // An answer to a question that was asked just before.
  if (i.pending && h.do !== "stop" && h.do !== "no") {
    if (i.pending.do === "draft") h = { do: "draft", text: h.do === "draft" && h.text ? h.text : i.text };
    else if (h.do === "time") h = i.pending.do === "remind" ? { do: "remind", what: i.pending.what, at: h.at } : { do: "move", at: h.at };
    else if (i.pending.do === "remind" && !i.pending.what && h.do === "unknown") h = { do: "remind", what: i.text, at: null };
    else if (h.do === "unknown") return { say: "I did not catch a time. Say one like “9 am”, or choose below.", pending: i.pending, options: ASK_TIME };
  }
  const settle = (c: Clock | { inMinutes: number } | null, pending: NonNullable<Said["pending"]>): { at: Date } | { ask: Said } => {
    if (!c) return { ask: { say: "What time should that be?", pending, options: ASK_TIME } };
    const m = momentOf(c, tz, now); if ("at" in m) return m.at > now ? m : { ask: { say: "That time has passed today. Which time do you mean?", pending, options: ASK_TIME } };
    return { ask: { say: m.either.length ? `Do you mean ${m.either.join(" or ")}?` : "That time has passed today. Which time do you mean?", pending, options: m.either.length ? m.either : ASK_TIME } };
  };
  const quiet = (d: Date) => (routine && inQuiet(d, tz, routine.quiet_from, routine.quiet_to) ? " That is in your quiet hours, so it comes without a sound." : "");
  switch (h.do) {
    case "stop": return { say: "Done. I have stopped listening.", stop: true, pending: null };
    case "no": return { say: i.pending ? "All right, nothing was set." : "That is fine. It will be here when you want it.", pending: null };
    case "remind": {
      const what = h.what || p?.act || ""; if (!what) return { say: "What should I remind you of?", pending: { do: "remind", what: "" } };
      const t = settle(h.at, { do: "remind", what }); if ("ask" in t) return t.ask;
      const r = await addReminder(ws, userId, what, t.at, now); return { say: `Your reminder is set for ${spoken(r.at, tz, now)}: ${what.replace(/[.]+$/, "")}.${quiet(r.at)}`, pending: null, kept: { label: "Your reminders", href: "#next" } };
    }
    case "move": {
      const t = settle(h.at, { do: "move" }); if ("ask" in t) return t.ask; const r = await moveReminder(userId, null, t.at);
      if (r) return { say: `Moved. “${r.text}” is now at ${spoken(r.at, tz, now)}.${quiet(r.at)}`, pending: null, kept: { label: "Your reminders", href: "#next" } };
      if (!p) return { say: "There is no reminder to move. What should I remind you of?", pending: { do: "remind", what: "" } };
      const a = await addReminder(ws, userId, p.act, t.at, now); return { say: `There was no reminder yet, so I set one for ${spoken(a.at, tz, now)}: ${p.act.replace(/[.]+$/, "")}.${quiet(a.at)}`, pending: null, kept: { label: "Your reminders", href: "#next" } };
    }
    case "draft": if (!h.text) return { say: "What should the draft say?", pending: { do: "draft" } }; await keep(ws, userId, "draft", h.text); return { say: "I kept that as a draft for you to check. Nothing was published or sent.", pending: null, kept: DRAFTS };
    case "questions": { const list = await questions(ws, userId, p); await keep(ws, userId, "draft", list.map((x, n) => `${n + 1}. ${x}`).join("\n"), { questions: true }); return { say: `I drafted three questions. ${list.join(" ")} Nobody has been contacted.`, pending: null, kept: DRAFTS }; }
    case "refuse": return { say: h.what === "pay" ? "I never move money or change a price by voice. Open Money, look at it, and decide there." : h.what === "message" ? "I do not send messages from here. Say “draft” and the words, and you can check and send it yourself." : "I cannot approve something by voice. Open Decisions, read exactly what it is, and decide there.", pending: null };
    case "why": return p ? { say: `${p.because} Source: ${p.source}.`, topic: p.topic, pending: null } : { say: b.note ?? "Choose something first, then ask me why.", pending: null };
    case "more": { const seen = new Set([...i.seen, i.topic]), next = b.points.find((x) => !seen.has(x.topic)); return next ? { say: tell(next), topic: next.topic, pending: null } : { say: "That is everything Torch knows right now. Nothing else is recorded.", pending: null }; }
    case "short": return p ? { say: h.minutes <= 15 ? `Then only this today: ${p.small} The rest can wait until tomorrow.` : `${h.minutes} minutes is enough. ${p.act}`, topic: p.topic, minutes: h.minutes, pending: null } : { say: "That is enough for one small step. Choose a direction first.", pending: null };
    case "yes": if (!p) return { say: "Tell me what you would like to do.", pending: null }; if (i.occurrence && p.focus) await keepFocus(userId, i.occurrence, p.focus); return { say: `${i.minutes && i.minutes <= 15 ? p.small : p.act} Open it with the button below.`, topic: p.topic, pending: null };
    case "time": return { say: "What should I do at that time?", options: p ? ["Remind me of this"] : [], pending: null };
    default: return { say: "I did not understand that. You can say “why”, “what else”, “draft three questions” or “remind me at 9 am”.", pending: null, unknown: true };
  }
}

const FocusInput = z.discriminatedUnion("kind", [z.object({ kind: z.literal("step"), path: z.uuid(), n: z.number().int().min(1).max(8), name: z.string().max(200) }).strict(), z.object({ kind: z.literal("mission"), id: z.uuid(), name: z.string().max(200) }).strict()]);
export const EveningInput = z.object({ how: z.enum(["done", "part", "stuck", "rest"]), text: z.string().trim().max(2000).default(""), focus: FocusInput.nullable(), occurrence: z.uuid().nullable().default(null) }).strict();
/** What the person says happened goes to exactly the step or mission that was on their screen. It is kept as their word, not as proof. */
export async function evening(ws: Ws, userId: string, raw: unknown, now = new Date()): Promise<{ say: string; tomorrow: string | null }> {
  const i = EveningInput.parse(raw), w = { ws: ws.id, user: userId, tz: ws.timezone }, f = i.focus; let name = "", put = false;
  if (f && !atLeast(ws.role, "editor")) throw new AppError("FORBIDDEN", "Your role can look at this, but not change it", 403);
  if (f?.kind === "step") {
    const p = (await view(w)).path; if (!p || p.id !== f.path || p.today?.n !== f.n) throw new AppError("CHANGED", "Your path has moved on since this page opened. Load it again.", 409); name = p.today.name;
    if (i.how === "done") { if (i.text.length < 3 && !p.steps[f.n - 1]!.seen) throw new AppError("WORDS", "Write one line about what you did", 422); await change(w, { op: "done", path: f.path, n: f.n, text: i.text }); put = true; }
    else if (i.how === "stuck") { await change(w, { op: "stuck", path: f.path, n: f.n, text: i.text.slice(0, 500) }); put = true; }
    else await change(w, { op: "move", path: f.path, n: f.n, days: 1 });
  } else if (f) { const m = await q1<{ title: string }>(`SELECT title FROM joint_missions WHERE workspace_id=$1 AND id=$2 AND status<>'ended'`, [ws.id, f.id]); if (!m) throw notFound("Mission"); name = m.title; }
  if (i.text || i.how !== "rest") await keep(ws, userId, "evening", i.text || { done: "Done.", part: "Partly done.", stuck: "Stuck.", rest: "" }[i.how], { how: i.how, ...(f ? { ...f, name } : {}) });
  if (i.occurrence) await q(`UPDATE rise_occurrences SET status='done', answered_at=now() WHERE id=$2 AND user_id=$1 AND kind='evening' AND status IN ('sent','missed')`, [userId, i.occurrence]);
  await audit({ workspaceId: ws.id, actor: `user:${userId}`, action: "rise.evening", entityId: f ? (f.kind === "step" ? f.path : f.id) : undefined, metadata: { how: i.how } });
  const next = (await brief(ws, userId, ["step", "mission"], now)).points[0], hello = { done: "Well done.", part: "Good, that counts.", stuck: "Getting stuck is normal.", rest: "Rest well. Nothing counts against you." }[i.how];
  return { say: `${hello}${name && i.how !== "rest" ? ` ${put ? "I wrote it down with" : "Your note is kept for"} “${name}”.` : ""}`, tomorrow: next ? (next.focus?.kind === "step" ? `${next.focus.name}: ${i.how === "done" ? next.act : next.small}` : next.say) : null };
}

export type Entry = { id: string; kind: "draft" | "evening"; text: string; about: string | null; at: string };
export const entries = async (ws: { id: string }, userId: string) => (await q<{ id: string; kind: Entry["kind"]; text: string; ref: { name?: string } | null; created_at: Date }>(`SELECT id, kind, text, ref, created_at FROM rise_entries WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 30`, [ws.id, userId])).map((e): Entry => ({ id: e.id, kind: e.kind, text: e.text, about: e.ref?.name ?? null, at: e.created_at.toISOString() }));
export async function editEntry(ws: { id: string }, userId: string, id: string, text: string | null) {
  const r = text === null ? await q1(`DELETE FROM rise_entries WHERE id=$1 AND user_id=$2 AND workspace_id=$3 RETURNING 1`, [id, userId, ws.id]) : await q1(`UPDATE rise_entries SET text=$4 WHERE id=$1 AND user_id=$2 AND workspace_id=$3 RETURNING 1`, [id, userId, ws.id, z.string().trim().min(1).max(4000).parse(text)]);
  if (!r) throw notFound("Note");
}
/** Everything TorchRise keeps about the person, for them to take away. */
export const mineAsText = async (userId: string) => JSON.stringify({ routine: await q1(`SELECT days, wake_at, checkin_at, evening_at, timezone, travel, speak, voice, lang, rate, volume, snooze, quiet_from, quiet_to, topics, active FROM rise_routines WHERE user_id=$1`, [userId]) ?? null, rings: await q(`SELECT kind, due_at, ring_at, text, status, delivery FROM rise_occurrences WHERE user_id=$1 ORDER BY due_at`, [userId]), notes: await q(`SELECT kind, text, ref, created_at FROM rise_entries WHERE user_id=$1 ORDER BY created_at`, [userId]), goals_and_tasks: await q(`SELECT kind, text, due_on::text, state, created_at, ended_at FROM rise_tasks WHERE user_id=$1 ORDER BY created_at`, [userId]), conversations: await q(`SELECT who, text, ai, created_at FROM rise_turns WHERE user_id=$1 ORDER BY id`, [userId]), coach: await q1(`SELECT ai, keep FROM rise_coach WHERE user_id=$1`, [userId]) ?? null, phone: (await q1<{ label: string }>(`SELECT label FROM rise_devices WHERE user_id=$1`, [userId]))?.label ?? null }, null, 2);
