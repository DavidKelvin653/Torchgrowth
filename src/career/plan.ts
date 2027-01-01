import { DateTime } from "luxon";
import { exercise, roleOf } from "./catalogue";
import { isClosed } from "./rules";
import type { Me } from "./store";

export type Milestone = { n: number; name: string; from: number; to: number; does: string; proof: string; done: boolean; skipped: boolean; have: string };
export type Plan = { day: number; days: number; steps: Milestone[]; current: number | null; counts: { applications: number; interviews: number; offers: number; talks: number; posts: number } };
export type Task = { key: string; title: string; why: string; view: string; act: string; minutes: number };
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const diff = (a: string, b: string) => Math.round(DateTime.fromISO(a).diff(DateTime.fromISO(b), "days").days);

/** Ticks come from what is recorded, not from tapping "done". A missed day takes nothing away. */
export function planOf(me: Omit<Me, "shares"> & { shares: Me["shares"] }): Plan {
  const c = me.career, k = c.plan_days / 90, had = (s: string) => new Set(me.events.filter((e) => e.stage === s).map((e) => e.job_id)).size, counts = { applications: had("applied"), interviews: had("interview"), offers: had("offer"), talks: me.people.filter((p) => p.stage === "replied" || p.stage === "talked").length, posts: me.drafts.filter((d) => d.posted_on).length };
  const gap = me.skills.some((s) => s.level === "learning"), shown = me.items.some((i) => i.confirmed_at && i.cleared && i.did), passed = me.shares.length > 0 || counts.posts > 0, wrote = me.people.filter((p) => p.stage !== "planned").length;
  const s: [string, number, number, string, string, boolean, string][] = [
    ["Choose a role and a first CV", 1, 7, "Choose the role, write one line about yourself, make a CV and choose one skill to work on.", "Role, headline, CV and one skill you are learning", Boolean(c.role && c.profile.headline && me.cvs.length && gap), [c.role && "role", c.profile.headline && "headline", me.cvs.length && "CV", gap && "skill to learn"].filter(Boolean).join(", ") || "nothing yet"],
    ["Show what you can do", 8, 21, "Describe one piece of work you may show, then share it with a link or a post.", "One confirmed piece of work, shared", shown && passed, [shown && "work you may show", passed && "shared"].filter(Boolean).join(", ") || "nothing yet"],
    ["Be seen", 22, 42, "Put a few useful posts online and note what people answered.", "Three posts online", counts.posts >= 3, many(counts.posts, "post", "posts")],
    ["Meet the right people", 43, 63, "Write to people who do this work, one at a time, and follow up once.", "Three people you wrote to, one answer", wrote >= 3 && counts.talks >= 1, `${many(wrote, "person", "people")} written to, ${many(counts.talks, "answer", "answers")}`],
    ["Apply and practise", 64, 84, "Apply for roles that fit and practise the questions that are hard for you.", "Three applications and three practice answers", counts.applications >= 3 && me.practice.length >= 3, `${many(counts.applications, "application", "applications")}, ${many(me.practice.length, "practice answer", "practice answers")}`],
    ["Look back and choose", 85, 90, "Compare where you are with where you began and choose what to try next.", "A few lines about what worked", Boolean(c.reviewed_at), c.reviewed_at ? "written" : "nothing yet"],
  ];
  const steps = s.map(([name, from, to, does, proof, done, have], i): Milestone => ({ n: i + 1, name, from: Math.max(1, Math.round((from - 1) * k) + 1), to: Math.round(to * k), does, proof, done, have, skipped: c.skipped.includes(i + 1) }));
  return { day: Math.max(1, diff(me.today, c.started_on) + 1), days: c.plan_days, steps, current: steps.find((x) => !x.done && !x.skipped)?.n ?? null, counts };
}

/** What closes, happens or waits soon. Roles that closed are left out, so nobody is reminded of them. */
export function soon(me: Pick<Me, "jobs" | "people" | "today">) {
  const open = me.jobs.filter((j) => !isClosed(j, me.today)), due = (d: string | null, n: number) => d !== null && d >= me.today && diff(d, me.today) <= n;
  return { closing: open.filter((j) => (j.stage === "saved" || j.stage === "preparing") && due(j.closes_on, 7)).sort((a, b) => a.closes_on!.localeCompare(b.closes_on!)), interviews: open.filter((j) => j.stage === "interview" && due(j.next_on, 7)).sort((a, b) => a.next_on!.localeCompare(b.next_on!)), follow: open.filter((j) => (j.stage === "applied" || j.stage === "interview" || j.stage === "offer") && j.next_on !== null && j.next_on <= me.today), people: me.people.filter((p) => p.stage !== "closed" && p.next_on !== null && p.next_on <= me.today) };
}
/** One thing for today. Dates come first, then the plan. An opening never waits for a milestone. */
export function taskFor(me: Me, plan: Plan, seen: Set<string>): Task | null {
  const c = me.career; if (c.paused) return null; const t: Task[] = [], add = (key: string, title: string, why: string, view: string, act: string, minutes: number) => t.push({ key, title, why, view, act, minutes: Math.min(minutes, Math.max(10, c.minutes)) }), s = soon(me), on = (d: string) => (d === me.today ? "today" : diff(d, me.today) === 1 ? "tomorrow" : `on ${DateTime.fromISO(d).toFormat("d LLLL")}`);
  for (const j of s.interviews) if (!me.practice.some((p) => p.job_id === j.id && p.created_at.slice(0, 10) >= me.today)) add(`interview:${j.id}`, `Practise for ${j.title}`, `The interview is ${on(j.next_on!)}.`, `practice&j=${j.id}`, "Practise", 15);
  for (const j of s.closing) add(`close:${j.id}`, `Finish your application for ${j.title}`, `It closes ${on(j.closes_on!)}.`, `jobs&j=${j.id}`, "Open it", 30);
  for (const j of s.follow) add(`follow:${j.id}:${j.next_on}`, `Ask about ${j.title}`, j.stage === "applied" ? "You applied a while ago. One short, polite question is fine." : "You wanted to come back to this today.", `jobs&j=${j.id}`, "Open it", 10);
  for (const p of s.people) add(`person:${p.id}:${p.next_on}`, `Write to ${p.name} again`, "You wanted to come back to this today. Once is enough.", `people`, "Open People", 10);
  const un = me.items.find((i) => !i.confirmed_at), learn = me.skills.find((k) => k.level === "learning"), show = me.items.find((i) => i.confirmed_at && i.cleared && i.did), role = roleOf(c.role_key), miss = role?.skills.find((k) => !me.skills.some((m) => m.name.toLowerCase() === k.toLowerCase()));
  if (!c.role) add("role", "Choose a role to aim for", "Everything else gets easier once you know what you want to be hired for.", "find", "Compare roles", 10);
  if (!me.items.length) add("item", role ? role.first : "Write down one thing you made or did", "It becomes an entry on your CV, a portfolio page and a first post.", "you", "Add it", 20);
  if (un) add(`confirm:${un.id}`, `Check the facts of ${un.title}`, "Torch leaves it out of everything until you say it is true.", "you", "Check it", 10);
  if (!c.profile.name || !c.profile.headline) add("headline", "Write your name and one line about yourself", "It stands at the top of your CV.", "you", "Write it", 10);
  if (me.items.some((i) => i.confirmed_at) && !me.cvs.length) add("cv", "Make your first CV", "Torch puts it together from the facts you confirmed.", "cv", "Make it", 10);
  if (!learn && miss) add(`gap:${miss}`, `Decide whether to learn ${miss}`, `${c.role} usually asks for it and it is not on your list.`, "you", "Look at your skills", 10);
  if (!me.jobs.some((j) => !isClosed(j, me.today))) add("job", "Save one role that looks right", "You do not have to be ready. Seeing what they ask for tells you what to do next.", "jobs", "Find one", 15);
  if (learn) add(`learn:${learn.name}`, exercise(learn.name), `It shows that you can do ${learn.name}, which you chose to learn.`, "you", "Add what you made", 30);
  if (show && !me.shares.length && !plan.counts.posts) add("show", `Show someone ${show.title}`, "One person who looks at it teaches you more than another evening of polishing.", "share", "Make a link", 10);
  if (plan.counts.posts < 3 && show) add("post", `Write a post about ${show.title}`, "Torch makes a first version from your own facts. You decide whether it goes online.", "posts", "Write it", 15);
  if (me.people.filter((p) => p.stage !== "planned").length < 3) add("meet", "Write to one person who does this work", "Ask one question that only they can answer.", "people", "Open People", 10);
  const weak = me.practice.find((p) => p.feedback.better.length > 1); add(weak ? `again:${weak.id}` : "practise", weak ? `Try “${weak.question}” again` : "Practise one interview question", weak ? `Last time: ${weak.feedback.better[0]}` : "Saying it once aloud makes the real one easier.", "practice", "Practise", 10);
  if (plan.day >= plan.steps[5]!.from && !c.reviewed_at) add("review", "Look back at your plan", "Write down what brought answers and what did not.", "", "Look back", 15);
  return t.find((x) => !seen.has(x.key)) ?? null;
}
