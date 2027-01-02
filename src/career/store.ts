import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { checkedFor } from "@/network/network";
import { masked } from "@/lib/private-data";
import { z } from "zod";
import { sha256Hex, randomToken } from "@/lib/crypto";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, conflict, notFound } from "@/lib/errors";
import { CAREER_GOALS, roleOf } from "./catalogue";
import { award, creditsOf, type Credits } from "./credits";
import { planOf, taskFor, type Plan, type Task } from "./plan";
import { readLink, type Get } from "./read";
import { buildCv, DRAFT, feedback, intro, letter, PEOPLE, post, questions, readText, sortText, STAGES, webLink, type Cv, type Feedback, type Found, type Item, type Job, type Profile, type Question, type Skill } from "./rules";

/** One person's career. Every statement here is limited to `user`; no business, role or teammate is ever asked. */
export type Career = { user_id: string; goal: (typeof CAREER_GOALS)[number]; role: string | null; role_key: string | null; place: string | null; mode: "any" | "remote" | "hybrid" | "onsite"; minutes: number; profile: Profile; plan_days: number; started_on: string; skipped: number[]; review: string | null; reviewed_at: Date | null; paused: boolean };
export type Version = { id: string; job_id: string | null; name: string; content: Cv; updated_at: string };
export type Draft = { id: string; item_id: string | null; kind: keyof typeof DRAFT; body: string; plan_on: string | null; posted_on: string | null; post_link: string | null; learned: string | null };
export type Person = { id: string; name: string; kind: keyof typeof PEOPLE; org: string | null; why: string | null; link: string | null; stage: "planned" | "written" | "replied" | "talked" | "closed"; next_on: string | null; message: string | null };
export type Practice = { id: string; job_id: string | null; question: string; kind: Question["kind"]; answer: string; spoken: boolean; feedback: Feedback; coach: string | null; created_at: string };
export type Share = { id: string; recipient: string; fields: string[]; items: string[]; expires_at: string; revoked_at: string | null; opened: number; opened_at: string | null };
export type Event = { job_id: string; stage: string; on_date: string; note: string | null };
export type Me = { career: Career; items: Item[]; skills: Skill[]; jobs: Job[]; events: Event[]; cvs: Version[]; drafts: Draft[]; people: Person[]; practice: Practice[]; shares: Share[]; today: string };
export type View = Me & { plan: Plan; task: Task | null; doneToday: boolean; credits: Credits };

const C = `user_id, goal, role, role_key, place, mode, minutes, profile, plan_days, started_on::text, skipped, review, reviewed_at, paused`;
const I = `id, kind, title, org, from_month, to_month, problem, did, proof, hard, improve, tools, link, source, cleared, confirmed_at`;
const J = `id, kind, title, org, place, mode, pay, eligible, link, body, closes_on::text, closed_at, checked_at, stage, next_on::text, notes, letter`;
const EMPTY: Profile = { name: "", headline: "", about: "", email: "", phone: "", links: [] };
const shape = (c: Career): Career => ({ ...c, profile: { ...EMPTY, ...c.profile } });
export const careerRow = async (user: string, c?: PoolClient) => { const r = await q1<Career>(`SELECT ${C} FROM careers WHERE user_id=$1${c ? " FOR UPDATE" : ""}`, [user], c); return r && shape(r); };
export const dayIn = (tz: string, now = new Date()) => DateTime.fromJSDate(now, { zone: tz }).toISODate()!;

export async function load(user: string, today: string): Promise<Me | null> {
  const career = await careerRow(user); if (!career) return null;
  const all = <T>(sql: string) => q<T & Record<string, unknown>>(sql, [user]) as Promise<T[]>;
  const [items, skills, jobs, events, cvs, drafts, people, practice, shares] = await Promise.all([
    all<Item>(`SELECT ${I} FROM career_items WHERE user_id=$1 ORDER BY COALESCE(to_month, from_month) DESC NULLS FIRST, created_at DESC`), all<Skill>(`SELECT name, level, item_id FROM career_skills WHERE user_id=$1 ORDER BY lower(name)`), all<Job>(`SELECT ${J} FROM career_jobs WHERE user_id=$1 ORDER BY closes_on NULLS LAST, created_at DESC`),
    all<Event>(`SELECT job_id, stage, on_date::text, note FROM career_events WHERE user_id=$1 ORDER BY id`), all<Version>(`SELECT id, job_id, name, content, updated_at::text FROM career_cvs WHERE user_id=$1 ORDER BY updated_at DESC`), all<Draft>(`SELECT id, item_id, kind, body, plan_on::text, posted_on::text, post_link, learned FROM career_drafts WHERE user_id=$1 ORDER BY posted_on DESC NULLS FIRST, plan_on NULLS LAST, created_at DESC`),
    all<Person>(`SELECT id, name, kind, org, why, link, stage, next_on::text, message FROM career_people WHERE user_id=$1 ORDER BY next_on NULLS LAST, created_at DESC`), all<Practice>(`SELECT id, job_id, question, kind, answer, spoken, feedback, coach, created_at::text FROM career_practice WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`), all<Share>(`SELECT id, recipient, fields, items::text[], expires_at::text, revoked_at::text, opened, opened_at::text FROM career_shares WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`),
  ]);
  return { career, items, skills, jobs, events, cvs, drafts, people, practice, shares, today };
}
export async function view(user: string, tz: string, now = new Date()): Promise<View | null> {
  const today = dayIn(tz, now), me = await load(user, today); if (!me) return null;
  const marks = await q<{ key: string; state: string }>(`SELECT key, state FROM career_tasks WHERE user_id=$1 AND on_date=$2`, [user, today]), plan = planOf(me);
  return { ...me, plan, task: taskFor(me, plan, new Set(marks.map((m) => m.key))), doneToday: marks.some((m) => m.state === "done"), credits: await creditsOf(user) };
}

const s = (n: number) => z.string().trim().max(n), opt = (n: number) => s(n).nullish().transform((v) => v || null), day = z.iso.date("Choose a day").or(z.literal("")).nullish().transform((v) => v || null), Id = z.uuid(), month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month").nullish().or(z.literal("")).transform((v) => v || null);
const link = (n: number) => s(n).nullish().transform((v, c) => { if (!v) return null; const u = webLink(/^https?:/i.test(v) ? v : `https://${v}`); if (!u) c.addIssue({ code: "custom", message: "This is not a web address" }); return u; });
const words = z.array(s(60)).max(40).transform((a) => [...new Map(a.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()]);
export const Target = z.object({ goal: z.enum(CAREER_GOALS), roleKey: opt(40), role: opt(120), place: opt(120), mode: z.enum(["any", "remote", "hybrid", "onsite"]).default("any"), minutes: z.number().int().min(10).max(240).default(30), skills: words.default([]) }).strict();
const ProfileIn = z.object({ name: s(120), headline: s(200), about: s(2000), email: s(200).refine((v) => !v || z.email().safeParse(v).success, "Check the email address"), phone: s(40), links: z.array(link(300)).max(5).transform((a) => a.filter((x): x is string => Boolean(x))) }).strict();
const ItemIn = z.object({ id: Id.optional(), kind: z.enum(["project", "work", "education", "certificate", "volunteering"]), title: s(160).min(1, "Give it a name"), org: opt(160), from: month, to: month, problem: opt(2000), did: opt(4000), proof: opt(2000), hard: opt(2000), improve: opt(2000), tools: words.default([]), link: link(500), source: z.enum(["typed", "pasted", "link"]).default("typed"), sure: z.boolean(), cleared: z.boolean() }).strict().refine((i) => !i.from || !i.to || i.from <= i.to, { message: "The end is before the start", path: ["to"] });
const JobIn = z.object({ id: Id.optional(), kind: z.enum(["job", "internship", "scholarship", "freelance", "mentoring"]).default("job"), title: s(200).min(1, "What is the role called?"), org: opt(200), place: opt(200), mode: z.enum(["remote", "hybrid", "onsite"]).nullish().transform((v) => v ?? null), pay: opt(200), eligible: opt(500), link: link(1000), body: opt(20000), closesOn: day, notes: opt(4000), read: z.boolean().default(false) }).strict();
const CvIn = z.object({ name: s(120), headline: s(200), about: s(2000), contact: z.array(s(300)).max(8).transform((a) => a.filter(Boolean)), skills: words, sections: z.array(z.object({ title: s(60), entries: z.array(z.object({ title: s(200), sub: s(200), when: s(60), lines: z.array(s(500)).max(12).transform((a) => a.filter(Boolean)) }).strict()).max(30) }).strict()).max(8) }).strict();
const FIELDS = ["about", "skills", "checked", "certificates", "email", "phone", "links"] as const;
const MAX = { career_items: 100, career_jobs: 300, career_cvs: 50, career_drafts: 200, career_people: 300, career_shares: 50 } as const;
const none = { ok: true as const };

/** Changes one person's own record. `get` is replaced in tests. Nothing here sends, applies, connects or publishes. */
export async function change(user: string, tz: string, op: string, b: Record<string, unknown>, o: { now?: Date; get?: Get } = {}): Promise<Record<string, unknown>> {
  const now = o.now ?? new Date(), today = dayIn(tz, now);
  if (op === "start") return start(user, Target.parse(b), today);
  // Outside a transaction: another site may be slow.
  if (op === "item.read") { const i = z.object({ text: s(20000).min(1, "Paste a description or a link") }).parse(b), url = /\s/.test(i.text) ? null : webLink(/^https?:/i.test(i.text) ? i.text : /^[\w.-]+\.[a-z]{2,}\//i.test(i.text) ? `https://${i.text}` : ""); if (!url) return { found: { ...sortText(i.text), source: "pasted" } }; const r = await readLink(url, "project", o.get); return { found: { ...r, source: "link", link: url } }; }
  if (op === "job.read") { const i = z.object({ text: s(20000).min(1, "Paste the vacancy or its link") }).parse(b), url = /\s/.test(i.text) ? null : webLink(/^https?:/i.test(i.text) ? i.text : `https://${i.text}`); if (!url) return { found: readText(i.text, DateTime.fromJSDate(now).setZone(tz) as DateTime<true>) }; return { found: { ...(await readLink(url, "job", o.get)), link: url, read: true } }; }
  if (op === "job.check") return checkJob(user, Id.parse(b.id), o.get);
  return tx(async (c) => {
    const me = await careerRow(user, c); if (!me) throw notFound("Career");
    const one = async <T extends Record<string, unknown>>(sql: string, args: unknown[], what: string) => { const r = await q1<T>(sql, [user, ...args], c); if (!r) throw notFound(what); return r; };
    const room = async (t: keyof typeof MAX) => { if ((await one<{ n: number }>(`SELECT count(*)::int n FROM ${t} WHERE user_id=$1`, [], "")).n >= MAX[t]) throw conflict("LIMIT", "This list is full. Remove something you no longer need."); };
    const items = () => q<Item>(`SELECT ${I} FROM career_items WHERE user_id=$1 ORDER BY created_at DESC`, [user], c), skills = () => q<Skill>(`SELECT name, level, item_id FROM career_skills WHERE user_id=$1`, [user], c), job = (id: unknown) => one<Job>(`SELECT ${J} FROM career_jobs WHERE user_id=$1 AND id=$2 FOR UPDATE`, [Id.parse(id)], "Saved role");
    const reward = () => award(c, user);
    switch (op) {
      case "target": { const i = Target.parse(b), r = roleOf(i.roleKey); await q(`UPDATE careers SET goal=$2, role_key=$3, role=$4, place=$5, mode=$6, minutes=$7, updated_at=now() WHERE user_id=$1`, [user, i.goal, r?.key ?? null, i.role ?? r?.title ?? null, i.place, i.mode, i.minutes], c); return none; }
      case "profile": { const p = ProfileIn.parse(b); await q(`UPDATE careers SET profile=$2, updated_at=now() WHERE user_id=$1`, [user, JSON.stringify(p)], c); await reward(); return none; }
      case "item.save": {
        const i = ItemIn.parse(b); if (!i.id) await room("career_items"); const v = [i.kind, i.title, i.org, i.from, i.to, i.problem, i.did, i.proof, i.hard, i.improve, i.tools, i.link, i.cleared, i.sure ? now : null];
        const r = i.id ? await one<{ id: string }>(`UPDATE career_items SET kind=$3, title=$4, org=$5, from_month=$6, to_month=$7, problem=$8, did=$9, proof=$10, hard=$11, improve=$12, tools=$13, link=$14, cleared=$15, confirmed_at=$16, updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, ...v], "Entry")
          : await one<{ id: string }>(`INSERT INTO career_items(user_id, kind, title, org, from_month, to_month, problem, did, proof, hard, improve, tools, link, cleared, confirmed_at, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`, [...v, i.source], "Entry");
        // Using a tool in confirmed work is what the person can show for that skill. A skill they set themselves keeps its level.
        if (i.sure) for (const t of i.tools) await q(`INSERT INTO career_skills(user_id, name, level, item_id) VALUES ($1,$2,'can',$3) ON CONFLICT (user_id, lower(name)) DO UPDATE SET item_id=COALESCE(career_skills.item_id, $3), updated_at=now()`, [user, t, r.id], c);
        else await q(`UPDATE career_skills SET item_id=NULL WHERE user_id=$1 AND item_id=$2`, [user, r.id], c);
        await reward(); return { id: r.id };
      }
      case "item.remove": await one(`DELETE FROM career_items WHERE user_id=$1 AND id=$2 RETURNING id`, [Id.parse(b.id)], "Entry"); await q(`UPDATE career_shares SET items=array_remove(items,$2) WHERE user_id=$1`, [user, b.id], c); return none;
      case "skill": {
        const i = z.object({ name: s(60).min(1), level: z.enum(["learning", "can"]).nullable(), itemId: Id.nullish() }).parse(b);
        if (!i.level) { await q(`DELETE FROM career_skills WHERE user_id=$1 AND lower(name)=lower($2)`, [user, i.name], c); return none; }
        if (i.itemId) await one(`SELECT id FROM career_items WHERE user_id=$1 AND id=$2 AND confirmed_at IS NOT NULL`, [i.itemId], "Confirmed entry");
        if ((await one<{ n: number }>(`SELECT count(*)::int n FROM career_skills WHERE user_id=$1`, [], "")).n >= 100) throw conflict("LIMIT", "That is a long list already. Remove a skill first.");
        await q(`INSERT INTO career_skills(user_id, name, level, item_id) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, lower(name)) DO UPDATE SET level=$3, item_id=CASE WHEN $5 THEN $4 ELSE career_skills.item_id END, updated_at=now()`, [user, i.name, i.level, i.itemId ?? null, i.itemId !== undefined], c); return none;
      }
      case "job.save": {
        const i = JobIn.parse(b), v = [i.kind, i.title, i.org, i.place, i.mode, i.pay, i.eligible, i.link, i.body, i.closesOn, i.notes];
        if (i.id) { await one(`UPDATE career_jobs SET kind=$3, title=$4, org=$5, place=$6, mode=$7, pay=$8, eligible=$9, link=$10, body=$11, closes_on=$12, notes=$13, closed_at=CASE WHEN closes_on IS DISTINCT FROM $12::date OR link IS DISTINCT FROM $10 THEN NULL ELSE closed_at END, updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, ...v], "Saved role"); return { id: i.id }; }
        await room("career_jobs"); const same = i.link ? await q1<{ id: string }>(`SELECT id FROM career_jobs WHERE user_id=$1 AND link=$2 LIMIT 1`, [user, i.link], c) : null; if (same) return { id: same.id, had: true };
        const r = await one<{ id: string }>(`INSERT INTO career_jobs(user_id, kind, title, org, place, mode, pay, eligible, link, body, closes_on, notes, checked_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [...v, i.read ? now : null], ""); await q(`INSERT INTO career_events(user_id, job_id, stage, on_date) VALUES ($1,$2,'saved',$3)`, [user, r.id, today], c); return { id: r.id };
      }
      case "job.stage": {
        const i = z.object({ id: Id, stage: z.enum(STAGES), on: day, note: opt(1000), nextOn: day }).parse(b), j = await job(i.id); if (i.stage === "applied" && !i.note) throw new AppError("EVIDENCE", "Say how you sent it, such as “on their website” or “by email to Ada”", 422); if (i.stage === "applied" && (i.on ?? today) > today) throw new AppError("FUTURE", "You can only record an application that you have sent", 422);
        const over = ["accepted", "declined", "rejected", "withdrawn"].includes(i.stage), next = over ? null : i.nextOn ?? (i.stage === "applied" ? DateTime.fromISO(i.on ?? today).plus({ days: 7 }).toISODate() : i.stage === j.stage ? j.next_on : null);
        await q(`UPDATE career_jobs SET stage=$3, next_on=$4, updated_at=now() WHERE user_id=$1 AND id=$2`, [user, i.id, i.stage, next], c); if (i.stage !== j.stage || i.note) await q(`INSERT INTO career_events(user_id, job_id, stage, on_date, note) VALUES ($1,$2,$3,$4,$5)`, [user, i.id, i.stage, i.on ?? today, i.note], c); return { nextOn: next };
      }
      case "job.next": { const i = z.object({ id: Id, on: day }).parse(b); await one(`UPDATE career_jobs SET next_on=$3, updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, i.on], "Saved role"); return none; }
      case "job.remove": await one(`DELETE FROM career_jobs WHERE user_id=$1 AND id=$2 RETURNING id`, [Id.parse(b.id)], "Saved role"); return none;
      case "letter": { const i = z.object({ id: Id, text: s(8000).optional() }).parse(b), j = await job(i.id), t = i.text ?? letter(me.profile, j, await items(), await skills()); await q(`UPDATE career_jobs SET letter=$3, stage=CASE WHEN stage='saved' THEN 'preparing' ELSE stage END, updated_at=now() WHERE user_id=$1 AND id=$2`, [user, i.id, t || null], c); return { text: t }; }
      case "cv.make": {
        await room("career_cvs"); const i = z.object({ jobId: Id.nullish() }).parse(b), j = i.jobId ? await job(i.jobId) : null, cv = buildCv(me.profile, await items(), await skills(), { job: j, role: me.role_key });
        const r = await one<{ id: string }>(`INSERT INTO career_cvs(user_id, job_id, name, content) VALUES ($1,$2,$3,$4) RETURNING id`, [j?.id ?? null, (j ? `${j.title}${j.org ? `, ${j.org}` : ""}` : me.role ?? "My CV").slice(0, 160), JSON.stringify(cv)], ""); if (j) await q(`UPDATE career_jobs SET stage='preparing', updated_at=now() WHERE user_id=$1 AND id=$2 AND stage='saved'`, [user, j.id], c); return { id: r.id };
      }
      case "cv.save": { const i = z.object({ id: Id, name: s(160).min(1, "Give this version a name"), content: CvIn }).parse(b); await one(`UPDATE career_cvs SET name=$3, content=$4, updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, i.name, JSON.stringify(i.content)], "CV"); return none; }
      case "cv.remove": await one(`DELETE FROM career_cvs WHERE user_id=$1 AND id=$2 RETURNING id`, [Id.parse(b.id)], "CV"); return none;
      case "draft.make": {
        await room("career_drafts"); const i = z.object({ itemId: Id, kind: z.enum(["story", "demo", "article", "question"]) }).parse(b), it = await one<Item>(`SELECT ${I} FROM career_items WHERE user_id=$1 AND id=$2`, [i.itemId], "Entry");
        if (!it.confirmed_at) throw new AppError("UNCONFIRMED", "Confirm that the facts are true first", 422); if (!it.cleared) throw new AppError("NOT_CLEARED", "Say first that you may show this work", 422);
        return { id: (await one<{ id: string }>(`INSERT INTO career_drafts(user_id, item_id, kind, body) VALUES ($1,$2,$3,$4) RETURNING id`, [it.id, i.kind, post(it, i.kind)], "")).id };
      }
      case "draft.save": { const i = z.object({ id: Id, body: s(8000).min(1, "Write something first"), planOn: day }).parse(b); await one(`UPDATE career_drafts SET body=$3, plan_on=$4 WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, i.body, i.planOn], "Draft"); return none; }
      case "draft.posted": { const i = z.object({ id: Id, on: day, link: link(1000), learned: opt(1000) }).parse(b); if ((i.on ?? today) > today) throw new AppError("FUTURE", "You can only record a post that is already online", 422); await one(`UPDATE career_drafts SET posted_on=$3, post_link=$4, learned=$5 WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, i.on ?? today, i.link, i.learned], "Draft"); return none; }
      case "draft.remove": await one(`DELETE FROM career_drafts WHERE user_id=$1 AND id=$2 RETURNING id`, [Id.parse(b.id)], "Draft"); return none;
      case "person.save": {
        const i = z.object({ id: Id.optional(), name: s(120).min(1, "What is their name?"), kind: z.enum(Object.keys(PEOPLE) as [keyof typeof PEOPLE]), org: opt(160), why: opt(500), link: link(500) }).strict().parse(b), v = [i.name, i.kind, i.org, i.why, i.link]; if (i.id) { await one(`UPDATE career_people SET name=$3, kind=$4, org=$5, why=$6, link=$7, updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, ...v], "Person"); return { id: i.id }; }
        await room("career_people"); const best = (await items()).find((x) => x.confirmed_at && x.cleared && x.kind === "project"); return one<{ id: string }>(`INSERT INTO career_people(user_id, name, kind, org, why, link, message) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [...v, intro(i, me.profile, me.role, best)], "");
      }
      case "person.message": { const i = z.object({ id: Id, text: s(2000) }).parse(b); await one(`UPDATE career_people SET message=$3, updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, i.text || null], "Person"); return none; }
      case "person.stage": { const i = z.object({ id: Id, stage: z.enum(["planned", "written", "replied", "talked", "closed"]), nextOn: day }).parse(b); await one(`UPDATE career_people SET stage=$3, next_on=$4, updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING id`, [i.id, i.stage, i.stage === "closed" ? null : i.nextOn ?? (i.stage === "written" ? DateTime.fromISO(today).plus({ days: 7 }).toISODate() : null)], "Person"); return none; }
      case "person.remove": await one(`DELETE FROM career_people WHERE user_id=$1 AND id=$2 RETURNING id`, [Id.parse(b.id)], "Person"); return none;
      case "practice": {
        const i = z.object({ jobId: Id.nullish(), question: s(500).min(1), answer: s(6000).min(1, "Say or write an answer first"), spoken: z.boolean().default(false) }).parse(b), j = i.jobId ? await job(i.jobId) : null, mine = await items(), known = questions(me.role, me.role_key, mine, await skills(), j).find((x) => x.text === i.question), kind = known?.kind ?? "work", f = feedback(i.question, kind, i.answer, mine, i.spoken);
        const r = await one<{ id: string }>(`INSERT INTO career_practice(user_id, job_id, question, kind, answer, spoken, feedback) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [j?.id ?? null, i.question, kind, i.answer, i.spoken, JSON.stringify(f)], ""); await reward(); return { id: r.id, feedback: f };
      }
      case "practice.remove": await one(`DELETE FROM career_practice WHERE user_id=$1 AND id=$2 RETURNING id`, [Id.parse(b.id)], "Answer"); return none;
      case "share.make": {
        await room("career_shares"); const i = z.object({ recipient: s(120).min(1, "Who is it for?"), fields: z.array(z.enum(FIELDS)).max(7), items: z.array(Id).max(20), days: z.union([z.literal(7), z.literal(30), z.literal(90)]) }).strict().parse(b), ok = await q<{ id: string }>(`SELECT id FROM career_items WHERE user_id=$1 AND id=ANY($2) AND confirmed_at IS NOT NULL AND cleared`, [user, i.items], c);
        if (ok.length !== new Set(i.items).size) throw new AppError("NOT_CLEARED", "You can only share work that you confirmed and may show", 422); if (!ok.length && !i.fields.includes("about") && !i.fields.includes("skills")) throw new AppError("EMPTY", "Choose something to show", 422);
        const token = randomToken(32); await q(`INSERT INTO career_shares(user_id, token_hash, recipient, fields, items, expires_at) VALUES ($1,$2,$3,$4,$5,$6)`, [user, sha256Hex(token), i.recipient, i.fields, ok.map((x) => x.id), DateTime.fromJSDate(now).plus({ days: i.days }).toJSDate()], c); return { url: `${env().APP_BASE_URL.replace(/\/$/, "")}/c/${token}` };
      }
      case "share.stop": await one(`UPDATE career_shares SET revoked_at=COALESCE(revoked_at, now()) WHERE user_id=$1 AND id=$2 RETURNING id`, [Id.parse(b.id)], "Link"); return none;
      case "task": { const i = z.object({ key: s(80).min(1), state: z.enum(["done", "later"]) }).parse(b); await q(`INSERT INTO career_tasks(user_id, on_date, key, state) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, on_date, key) DO UPDATE SET state=$4`, [user, today, i.key, i.state], c); return none; }
      case "plan": { const i = z.object({ days: z.union([z.literal(60), z.literal(90), z.literal(120), z.literal(180)]).optional(), skip: z.number().int().min(1).max(6).optional(), open: z.number().int().min(1).max(6).optional(), paused: z.boolean().optional() }).parse(b); await q(`UPDATE careers SET plan_days=COALESCE($2,plan_days), paused=COALESCE($3,paused), skipped=(SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),'{}') FROM unnest(CASE WHEN $4::int IS NULL THEN skipped ELSE skipped || $4::int END) x WHERE x IS DISTINCT FROM $5::int), updated_at=now() WHERE user_id=$1`, [user, i.days ?? null, i.paused ?? null, i.skip ?? null, i.open ?? null], c); return none; }
      case "review": { const t = s(2000).min(1, "Write one line first").parse(b.text); await q(`UPDATE careers SET review=$2, reviewed_at=$3, updated_at=now() WHERE user_id=$1`, [user, t, now], c); return none; }
      case "forget": await q(`DELETE FROM careers WHERE user_id=$1`, [user], c); return none;
      default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
    }
  });
}

async function start(user: string, i: z.output<typeof Target>, today: string) {
  const r = roleOf(i.roleKey), mail = (await q1<{ email: string }>(`SELECT email FROM users WHERE id=$1`, [user]))!.email;
  return tx(async (c) => {
    // Opening it twice never starts over: what was written stays.
    await q(`INSERT INTO careers(user_id, goal, role_key, role, place, mode, minutes, started_on, profile) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (user_id) DO NOTHING`, [user, i.goal, r?.key ?? null, i.role ?? r?.title ?? null, i.place, i.mode, i.minutes, today, JSON.stringify({ ...EMPTY, email: mail })], c);
    for (const k of i.skills) await q(`INSERT INTO career_skills(user_id, name, level) VALUES ($1,$2,'can') ON CONFLICT DO NOTHING`, [user, k], c);
    return { ok: true };
  });
}

/** Looks again at a saved page. Gone or past its date: closed. Anything unclear changes nothing. */
export async function checkJob(user: string, id: string, get?: Get): Promise<{ state: "open" | "closed" | "unclear" }> {
  const j = await q1<{ link: string | null; closes_on: string | null }>(`SELECT link, closes_on::text FROM career_jobs WHERE user_id=$1 AND id=$2`, [user, id]); if (!j) throw notFound("Saved role"); if (!j.link) return { state: "unclear" };
  let f: Found; try { f = await readLink(j.link, "job", get); } catch { await q(`UPDATE career_jobs SET checked_at=now() WHERE id=$1 AND user_id=$2`, [id, user]); return { state: "unclear" }; }
  const over = f.gone || /\b(no longer (?:accepting|available|open)|(?:position|vacancy|job|posting) (?:has been |is |was )?(?:closed|filled|expired)|applications? (?:are |have )?closed)\b/i.test((f.body ?? "").slice(0, 6000));
  await q(`UPDATE career_jobs SET checked_at=now(), closed_at=CASE WHEN $3 THEN COALESCE(closed_at, now()) ELSE NULL END, closes_on=COALESCE(closes_on, $4) WHERE id=$1 AND user_id=$2`, [id, user, Boolean(over), f.closes_on ?? null]); return { state: over ? "closed" : "open" };
}
/** Every few days, for roles that somebody still prepares. */
export async function checkJobs(get?: Get, limit = 40) {
  const due = await q<{ id: string; user_id: string }>(`SELECT j.id, j.user_id FROM career_jobs j JOIN careers c ON c.user_id=j.user_id AND NOT c.paused WHERE j.link IS NOT NULL AND j.closed_at IS NULL AND j.stage IN ('saved','preparing') AND (j.closes_on IS NULL OR j.closes_on >= CURRENT_DATE - 1) AND COALESCE(j.checked_at, j.created_at) < now() - interval '3 days' ORDER BY j.checked_at NULLS FIRST LIMIT $1`, [limit]);
  for (const j of due) await checkJob(j.user_id, j.id, get).catch(() => undefined); return due.length;
}

const dayOf = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export type Shared = { name: string; headline: string; about: string | null; skills: { name: string; state: string; seen?: string }[]; items: Item[]; contact: string[]; recipient: string; expires: string };
/** What a link shows now. Read fresh each time, so that taking something back works at once. */
export async function openShare(token: string, count = true): Promise<Shared | null> {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const h = sha256Hex(token), r = count ? await q1<Share & { user_id: string }>(`UPDATE career_shares SET opened=opened+1, opened_at=now() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now() RETURNING id, user_id, recipient, fields, items::text[], expires_at::text`, [h]) : await q1<Share & { user_id: string }>(`SELECT id, user_id, recipient, fields, items::text[], expires_at::text FROM career_shares WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now()`, [h]);
  const me = r && (await careerRow(r.user_id)); if (!r || !me) return null; const f = new Set(r.fields), p = me.profile;
  const items = await q<Item>(`SELECT ${I} FROM career_items WHERE user_id=$1 AND confirmed_at IS NOT NULL AND cleared AND (id=ANY($2) OR ($3 AND kind='certificate')) ORDER BY COALESCE(to_month, from_month) DESC NULLS FIRST`, [r.user_id, r.items, f.has("certificates")]), shown = new Set(items.map((i) => i.id));
  const skills = f.has("skills") ? (await q<Skill>(`SELECT name, level, item_id FROM career_skills WHERE user_id=$1 AND level='can' ORDER BY item_id IS NULL, lower(name)`, [r.user_id])).map((k) => ({ name: k.name, state: k.item_id && shown.has(k.item_id) ? `Evidence attached: ${items.find((i) => i.id === k.item_id)!.title}` : "Self-reported" })) : [];
  // Who looked is not named: the reviewer agreed to be read by members, not by everybody who gets a link.
  const seen = f.has("checked") && skills.length ? await checkedFor(r.user_id) : [];
  return { name: p.name, headline: p.headline, about: f.has("about") ? p.about : null, skills: skills.map((k) => { const x = seen.find((y) => y.skill.toLowerCase() === k.name.toLowerCase()); return x ? { ...k, seen: `Another member of Torch looked at: ${masked(x.looked)}, on ${dayOf(x.on)}. Until ${dayOf(x.until)}.` } : k; }), items, contact: [f.has("email") ? p.email : "", f.has("phone") ? p.phone : "", ...(f.has("links") ? p.links : [])].filter(Boolean), recipient: r.recipient, expires: r.expires_at };
}
