import { DateTime } from "luxon";
import { EMAIL, KEY, masked, PHONE } from "@/lib/private-data";
import { roleOf, skillsIn } from "./catalogue";

/** Everything the career pages work out by themselves. Plain rules: no model, no network, no database. */
export type Item = { id: string; kind: "project" | "work" | "education" | "certificate" | "volunteering"; title: string; org: string | null; from_month: string | null; to_month: string | null; problem: string | null; did: string | null; proof: string | null; hard: string | null; improve: string | null; tools: string[]; link: string | null; source: "typed" | "pasted" | "link"; cleared: boolean; confirmed_at: string | Date | null };
export type Profile = { name: string; headline: string; about: string; email: string; phone: string; links: string[] };
export type Job = { id: string; kind: string; title: string; org: string | null; place: string | null; mode: "remote" | "hybrid" | "onsite" | null; pay: string | null; eligible: string | null; link: string | null; body: string | null; closes_on: string | null; closed_at: string | Date | null; checked_at: string | Date | null; stage: Stage; next_on: string | null; notes: string | null; letter: string | null };
export type Skill = { name: string; level: "learning" | "can"; item_id: string | null };
export const STAGES = ["saved", "preparing", "applied", "interview", "offer", "accepted", "declined", "rejected", "withdrawn"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE: Record<Stage, string> = { saved: "Saved", preparing: "Preparing", applied: "Applied", interview: "Interview", offer: "Offer", accepted: "Accepted", declined: "You declined", rejected: "Not chosen", withdrawn: "Withdrawn" };
export const KINDS: Record<Item["kind"], string> = { project: "Project", work: "Work", education: "Education", certificate: "Certificate", volunteering: "Volunteering" };
const clean = (s: string | null | undefined) => (s ?? "").replace(/\r/g, "").trim(), end = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`), lower = (s: string) => (/^[A-Z][a-z]/.test(s) && !/^I\b/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
const sentences = (t: string) => clean(t).split(/(?<=[.!?])\s+|\n+/).map((x) => x.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);

/** Sorts someone's own description into the parts of a case study. It moves their sentences and writes none. */
export function sortText(text: string) {
  const out = { problem: [] as string[], did: [] as string[], proof: [] as string[], hard: [] as string[], improve: [] as string[] };
  for (const s of sentences(text)) {
    const k = /\b(next time|would (?:like to |now )?(?:improve|change|add|do)|could be better|improve it|in future)\b/i.test(s) ? "improve" : /\b(tested|testing|checked|measured|tried it with|feedback|result|users? said)\b/i.test(s) ? "proof"
      : /\b(bug|broke|failed|failure|mistake|went wrong|difficult|hard part|struggled|twice)\b/i.test(s) ? "hard" : /\b(i|we)\b[^.]{0,20}\b(built|made|wrote|created|designed|set up|developed|coded|planned|led|organi[sz]ed|taught|used|fixed|helped|sold|managed)\b/i.test(s) ? "did" : /\b(problem|needed|wanted|because|had to|kept|used to|without)\b/i.test(s) ? "problem" : "did";
    out[k].push(s);
  }
  return { problem: out.problem.join(" "), did: out.did.join("\n"), proof: out.proof.join(" "), hard: out.hard.join(" "), improve: out.improve.join(" "), tools: skillsIn(text) };
}

/** What to look at before this is shown to anybody. */
export function flags(i: Pick<Item, "kind" | "title" | "org" | "problem" | "did" | "proof" | "hard" | "improve" | "link" | "cleared" | "confirmed_at">): string[] {
  const t = [i.title, i.org, i.problem, i.did, i.proof, i.hard, i.improve].filter(Boolean).join("\n"), out: string[] = [], n = [...new Set(t.match(/\d+(?:[.,]\d+)?\s?%|\b\d+(?:\.\d+)?x\b|[₦$€£]\s?\d[\d,.]*\w?/g) ?? [])].slice(0, 3);
  if (!i.confirmed_at) out.push("You have not confirmed these facts yet, so they are left out of everything you share.");
  if (n.length) out.push(`You mention ${n.join(", ")}. Keep ${n.length > 1 ? "them" : "it"} only if you can show where ${n.length > 1 ? "they come" : "it comes"} from.`);
  if (t.match(KEY)) out.push("Something here looks like a password or key. Torch takes it out of every file and post.");
  if (t.match(EMAIL) || t.match(PHONE)) out.push("There is an email address or phone number in the text. Torch takes it out of every file and post.");
  if (/\bwe\b/i.test(i.did ?? "") && !/\bI\b/.test(i.did ?? "")) out.push("You write “we”. Say which part you did yourself.");
  if (/\bclient|confidential|internal\b/i.test(t) && !i.cleared) out.push("This may be someone else's work or information. Ask before you show it.");
  return out;
}

const month = (m: string | null) => (m ? DateTime.fromISO(`${m}-01`).toFormat("LLL yyyy") : "");
export const when = (i: Pick<Item, "kind" | "from_month" | "to_month">) => (i.from_month && i.to_month && i.from_month !== i.to_month ? `${month(i.from_month)} to ${month(i.to_month)}` : i.from_month && !i.to_month && (i.kind === "work" || i.kind === "volunteering" || i.kind === "education") ? `${month(i.from_month)} to now` : month(i.to_month ?? i.from_month));
export type CvEntry = { title: string; sub: string; when: string; lines: string[] };
export type Cv = { name: string; headline: string; about: string; contact: string[]; skills: string[]; sections: { title: string; entries: CvEntry[] }[] };
const SECTIONS: [Item["kind"], string][] = [["work", "Experience"], ["project", "Projects"], ["volunteering", "Volunteering"], ["education", "Education"], ["certificate", "Certificates"]];
const wanted = (job: Pick<Job, "title" | "body"> | null, role: string | null, mine: string[]) => new Set((job ? skillsIn(`${job.title}\n${job.body ?? ""}`, mine) : roleOf(role)?.skills ?? []).map((s) => s.toLowerCase()));
/** Only confirmed facts, in the person's own words. A vacancy changes the order, never the facts. */
export function buildCv(p: Profile, items: Item[], skills: Skill[], o: { job?: Pick<Job, "title" | "body"> | null; role?: string | null } = {}): Cv {
  const want = wanted(o.job ?? null, o.role ?? null, skills.map((s) => s.name)), score = (i: Item) => i.tools.filter((t) => want.has(t.toLowerCase())).length, ok = items.filter((i) => i.confirmed_at);
  const entry = (i: Item): CvEntry => ({ title: masked(i.title), sub: masked(i.org ?? ""), when: when(i), lines: [...sentences(i.did ?? ""), ...sentences(i.proof ?? "")].slice(0, 6).map((l) => masked(l)) });
  const known = skills.filter((s) => s.level === "can").map((s) => s.name);
  return { name: p.name, headline: p.headline, about: masked(p.about), contact: [p.email, p.phone, ...p.links].filter(Boolean), skills: [...known.filter((s) => want.has(s.toLowerCase())), ...known.filter((s) => !want.has(s.toLowerCase()))],
    sections: SECTIONS.map(([k, title]) => ({ title, entries: ok.filter((i) => i.kind === k).sort((a, b) => score(b) - score(a) || (b.to_month ?? b.from_month ?? "9999").localeCompare(a.to_month ?? a.from_month ?? "9999")).map(entry) })).filter((s) => s.entries.length) };
}
/** Warnings about a whole CV: what an employer would ask for and what is not there. */
export function cvGaps(c: Cv): string[] {
  return [!c.name && "Your name is missing.", !c.contact.length && "There is no way to reach you on it. Add an email address or phone number under You.", !c.headline && "Add one line that says what you do.", !c.sections.length && "There is no confirmed work, project or education on it yet.", !c.skills.length && "No skills yet. Mark what you can do under Skills."].filter((x): x is string => Boolean(x));
}

export type Match = { have: { skill: string; proof: string | null }[]; learning: string[]; gaps: string[]; unknown: string[]; notes: string[]; careful: string[] };
/** What the vacancy names next to what the person recorded. No score: a number would look more certain than this is. */
export function matchJob(j: Pick<Job, "title" | "body" | "pay" | "place" | "mode" | "closes_on" | "eligible">, me: { skills: Skill[]; items: Item[]; place: string | null; mode: string }): Match {
  const text = `${j.title}\n${j.body ?? ""}`, asks = skillsIn(text, me.skills.map((s) => s.name)), find = (n: string) => me.skills.find((s) => s.name.toLowerCase() === n.toLowerCase());
  const have = asks.flatMap((a) => { const s = find(a); return s?.level === "can" ? [{ skill: a, proof: me.items.find((i) => i.id === s.item_id && i.confirmed_at)?.title ?? null }] : []; }), learning = asks.filter((a) => find(a)?.level === "learning");
  const notes: string[] = [], years = /(\d+)\s*(?:\+|or more)?\s*years?/i.exec(text)?.[1];
  if (j.mode && me.mode !== "any" && j.mode !== me.mode) notes.push(`It is ${j.mode === "onsite" ? "on site" : j.mode}. You asked for ${me.mode === "onsite" ? "on site" : me.mode}.`);
  if (years) notes.push(`It mentions ${years} ${years === "1" ? "year" : "years"}. Decide yourself whether your projects are enough to try.`);
  if (j.mode !== "remote" && me.place && j.place && !j.place.toLowerCase().includes(me.place.toLowerCase().split(",")[0]!.trim())) notes.push(`It is in ${j.place}. You are looking in ${me.place}.`);
  return { have, learning, gaps: asks.filter((a) => !find(a)), unknown: [!asks.length && "the skills it asks for", !j.pay && "the pay", !j.closes_on && "the closing date", !j.mode && "whether it is remote", !j.eligible && "who may apply"].filter((x): x is string => Boolean(x)), notes, careful: careful(text) };
}
export function careful(text: string): string[] {
  const out: string[] = [];
  if (/\b(registration|processing|application|training|form|interview|medical|uniform|security)\s+(fee|deposit|payment)|\bpay (?:a|the|an) (?:small )?(?:fee|deposit)|refundable (?:fee|deposit)/i.test(text)) out.push("It asks for money. Real employers do not charge you to apply or start.");
  if (/\b(bvn|nin|atm card|card number|bank password|otp|pin code)\b/i.test(text)) out.push("It asks for bank or identity details. Do not send these to apply.");
  if (/\b(no experience (?:needed|required)[^.]{0,60}(?:\d{3,}|per day|daily)|earn up to|guaranteed income|work \d+ minutes)\b/i.test(text)) out.push("It promises money for very little. Look up the company before you answer.");
  return out;
}

/** A closing date only when it can be read one way. 04/05 could be two dates, so it is left for the person. */
export function dateIn(text: string, now = DateTime.now()): string | null {
  const near = /(?:clos(?:es|ing)(?: date)?|deadline|apply (?:by|before)|applications? close|last date|valid until|expires?)[^\n]{0,60}/i.exec(text)?.[0]; if (!near) return null;
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(near), dm = /(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\.?,?\s*(\d{4})?/.exec(near), md = /([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})?/.exec(near), sl = /(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.exec(near);
  const named = (d: string, m: string, y?: string) => { const mo = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m.slice(0, 3).toLowerCase()) + 1; if (!mo) return null; let x = DateTime.fromObject({ year: Number(y ?? now.year), month: mo, day: Number(d) }); if (!y && x.isValid && x < now.minus({ months: 2 })) x = x.plus({ years: 1 }); return x.isValid ? x.toISODate() : null; };
  if (iso && DateTime.fromISO(iso[0]).isValid) return iso[0];
  if (sl) { const a = Number(sl[1]), b = Number(sl[2]), x = a > 12 ? DateTime.fromObject({ year: Number(sl[3]), month: b, day: a }) : b > 12 || a === b ? DateTime.fromObject({ year: Number(sl[3]), month: a, day: b }) : null; return x?.isValid ? x.toISODate() : null; }
  return (dm && named(dm[1]!, dm[2]!, dm[3])) || (md && named(md[2]!, md[1]!, md[3])) || null;
}
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", ndash: "–", mdash: "—", rsquo: "’", bull: "•" };
const plain = (h: string) => h.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<\/(p|li|div|h\d|ul|ol|tr)>|<br\s*\/?>/gi, "\n").replace(/<li[^>]*>/gi, "- ").replace(/<[^>]+>/g, " ").replace(/&(#?\w+);/g, (m, e: string) => ENT[e] ?? (/^#\d+$/.test(e) ? String.fromCodePoint(Math.min(0x10ffff, Number(e.slice(1)))) : m)).replace(/[ \t]+/g, " ").replace(/ ?\n[ \n]*/g, "\n").trim();
export type Found = Partial<Pick<Job, "title" | "org" | "place" | "mode" | "pay" | "eligible" | "body" | "closes_on">> & { kind?: string; gone?: boolean };
/** A vacancy as the person pasted it. */
export function readText(text: string, now = DateTime.now()): Found {
  const t = clean(text), line = (re: RegExp) => re.exec(t)?.[1]?.trim().slice(0, 190), first = t.split("\n")[0]!.trim();
  const title = line(/^(?:job title|title|position|role)\s*[:–-]\s*(.+)$/im) ?? (first.length <= 90 && !/[.!]$/.test(first) ? first : /\b(?:hiring|looking for|seeking)\s+(?:an?\s+)?([A-Z][\w /+&-]{3,70}?)(?=\s+(?:to|who|with|in|at|for)\b|[.,\n])/.exec(t)?.[1]);
  return { title, org: line(/^(?:company|employer|organi[sz]ation)\s*[:–-]\s*(.+)$/im), place: line(/^(?:location|place|city)\s*[:–-]\s*(.+)$/im), pay: line(/^(?:salary|pay|stipend|budget|compensation)\s*[:–-]\s*(.+)$/im), eligible: line(/^(?:eligibility|who can apply|requirements?)\s*[:–-]\s*(.+)$/im), mode: modeIn(t), kind: kindIn(t), body: t.slice(0, 20000), closes_on: dateIn(t, now) };
}
const modeIn = (t: string) => (/\bhybrid\b/i.test(t) ? "hybrid" : /\b(fully |100% )?remote\b|work from home/i.test(t) && !/\b(not|no) remote\b/i.test(t) ? "remote" : /\bon[- ]?site\b|in[- ]office/i.test(t) ? "onsite" : null);
const kindIn = (t: string) => (/\bintern(ship)?\b/i.test(t.slice(0, 600)) ? "internship" : /\bscholarship|fellowship|bursary\b/i.test(t.slice(0, 600)) ? "scholarship" : /\bfreelance|project brief|contract work\b/i.test(t.slice(0, 600)) ? "freelance" : "job");
type Ld = Record<string, unknown>;
/** A vacancy page. Employers describe a vacancy for search engines in a fixed form; that form is read first. */
export function readPage(html: string, now = DateTime.now()): Found {
  const all: Ld[] = []; for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { const walk = (x: unknown): void => { if (Array.isArray(x)) return x.forEach(walk); if (x && typeof x === "object") { all.push(x as Ld); walk((x as Ld)["@graph"]); } }; walk(JSON.parse(m[1]!)); } catch { /* not readable, so the page itself is used */ } }
  const j = all.find((x) => x["@type"] === "JobPosting" || (Array.isArray(x["@type"]) && x["@type"].includes("JobPosting"))), str = (v: unknown, n = 190) => (typeof v === "string" && v.trim() ? plain(v).slice(0, n) : undefined), one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Ld | undefined;
  if (!j) { const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1], body = plain(html.replace(/<(header|nav|footer)[\s\S]*?<\/\1>/gi, " ")), t = readText(body, now); return { ...t, title: title ? plain(title).split(/\s[|–-]\s/)[0]!.slice(0, 190) : t.title }; }
  const ad = one(one(j.jobLocation)?.address), sal = one(j.baseSalary), val = sal?.value as Ld | number | string | undefined, num = typeof val === "object" ? [val?.minValue ?? val?.value, val?.maxValue].filter((x) => x !== undefined && x !== null).join(" to ") : val, body = str(j.description, 20000) ?? "", until = typeof j.validThrough === "string" ? DateTime.fromISO(j.validThrough) : null, type = String(j.employmentType ?? "");
  return { title: str(j.title), org: str(one(j.hiringOrganization)?.name ?? j.hiringOrganization), place: ad ? [ad.addressLocality, ad.addressRegion, one(ad.addressCountry)?.name ?? ad.addressCountry].filter((x) => typeof x === "string").join(", ").slice(0, 190) || undefined : undefined, mode: j.jobLocationType === "TELECOMMUTE" ? "remote" : modeIn(body),
    pay: num ? [sal?.currency, num, typeof val === "object" && val?.unitText ? `each ${String(val.unitText).toLowerCase()}` : ""].filter(Boolean).join(" ").slice(0, 190) : undefined, kind: /INTERN/i.test(type) ? "internship" : kindIn(`${str(j.title) ?? ""}`), body, closes_on: until?.isValid ? until.toISODate() : dateIn(body, now), eligible: str(one(j.applicantLocationRequirements)?.name) };
}

/** Closed for reminders: the date has passed or the page is gone. Something already sent goes on. */
export const isClosed = (j: Pick<Job, "closes_on" | "closed_at" | "stage">, today: string) => (j.stage === "saved" || j.stage === "preparing") && (Boolean(j.closed_at) || (j.closes_on !== null && j.closes_on < today));

export function letter(p: Profile, j: Pick<Job, "title" | "org" | "body">, items: Item[], skills: Skill[]): string {
  const want = wanted(j, null, skills.map((s) => s.name)), ok = items.filter((i) => i.confirmed_at && i.cleared && i.did), best = [...ok].sort((a, b) => b.tools.filter((t) => want.has(t.toLowerCase())).length - a.tools.filter((t) => want.has(t.toLowerCase())).length).slice(0, 2), can = skills.filter((s) => s.level === "can" && want.has(s.name.toLowerCase())).map((s) => s.name), miss = [...want].length - can.length;
  const about = (i: Item) => `${i.kind === "project" ? `In a project of mine, ${i.title}${i.org ? ` (${i.org})` : ""}` : `For ${i.title}${i.org ? ` at ${i.org}` : ""}`}, this is what I did: ${end(lower(sentences(i.did!)[0]!))}${i.proof ? ` ${end(sentences(i.proof)[0]!)}` : ""}`;
  return masked([`Dear ${j.org ? `${j.org} team` : "hiring team"},`, `I would like to apply for ${j.title}.${can.length ? ` Your vacancy asks for ${can.slice(0, 3).join(", ")}, which I can do.` : ""}`, ...best.map(about), best.length ? "" : "[Write two sentences about something you did that is close to this work.]", miss > 0 && best.length ? "Some of what you ask for is new to me. I would be glad to tell you how I learn." : "", `[Say in one sentence why ${j.org ?? "this organisation"} interests you. Only you know this.]`, "I would welcome a conversation.", `Kind regards,\n${p.name || "[Your name]"}`].filter(Boolean).join("\n\n"));
}

export const DRAFT = { story: "What I learned", demo: "Show it working", article: "Longer article", question: "Start a conversation" } as const;
/** A post out of one piece of work. Only what the person confirmed and may show; secrets and addresses are taken out. */
export function post(i: Item, kind: keyof typeof DRAFT): string {
  const s = (v: string | null) => (v ? end(clean(v).replace(/\n+/g, " ")) : ""), what = `${i.title}${i.org ? ` (${i.org})` : ""}`, link = i.link ? `\n\n${i.link}` : "", ask = "What would you have done differently?";
  const t = kind === "story" ? [s(i.hard) || `I finished ${end(what)}`, i.hard ? `It happened while I worked on ${end(what)}` : "", s(i.problem), s(i.did), s(i.proof), i.improve ? `What I would do next: ${lower(s(i.improve))}` : "", ask]
    : kind === "demo" ? [`${what}, in 30 seconds.`, "[Add a short screen recording or three pictures. Check that no customer, password or private code is visible.]", s(i.problem) && `The problem: ${s(i.problem)}`, `What you see: ${s(i.did)}`, "Tell me where you would get stuck."]
    : kind === "article" ? [what, i.problem ? `1. The problem\n${s(i.problem)}` : "1. The problem\n[Who had it, and how did they deal with it?]", `2. What I did\n${s(i.did)}`, i.hard ? `3. What went wrong\n${s(i.hard)}` : "", i.proof ? `4. How I checked it\n${s(i.proof)}` : "", i.improve ? `5. What I would change\n${s(i.improve)}` : ""]
    : [i.hard ? `A question for people who do this every day. ${s(i.hard)}` : `A question for people who know ${i.tools[0] ?? "this work"}.`, `I ran into it with ${end(what)}`, "How do you handle this?"];
  return masked(t.filter(Boolean).join("\n\n")) + (kind === "question" ? "" : link);
}

export const PEOPLE = { recruiter: "Recruiter", manager: "Hiring manager", founder: "Founder", peer: "Someone who does this work", community: "Community", mentor: "Mentor" } as const;
export function intro(p: { name: string; kind: keyof typeof PEOPLE; org: string | null; why: string | null }, me: Profile, role: string | null, item: Item | undefined): string {
  const first = p.name.split(" ")[0]!, r = role ?? "this work", proof = item ? ` I recently finished ${item.title}.` : "", why = p.why ? ` ${end(p.why)}` : "", me1 = me.name ? `\n\n${me.name}` : "";
  const ask = { recruiter: `I am looking for work as ${r}.${proof} May I send you my CV for openings that fit?`, manager: `I would like to work as ${r}${p.org ? ` at ${p.org}` : ""}.${proof} What do you look for first in someone new?`, founder: `I am building experience as ${r}.${proof} Is there a small problem in your team that I could help with?`, peer: `I am learning to work as ${r}.${proof} What do you wish you had known in your first month?`, community: `I am new here and learning to work as ${r}.${proof} Where do beginners start best?`, mentor: `I am working towards ${r}.${proof} Could I ask you two questions by message? No call needed.` }[p.kind];
  return masked(`Hello ${first},${why} ${ask}${me1}`);
}

export type Question = { kind: "you" | "work" | "skill" | "pressure" | "company" | "pay" | "exercise"; text: string; tip: string };
export function questions(role: string | null, roleKey: string | null, items: Item[], skills: Skill[], job: Pick<Job, "title" | "org" | "body"> | null): Question[] {
  const asks = job ? skillsIn(`${job.title}\n${job.body ?? ""}`, skills.map((s) => s.name)) : roleOf(roleKey)?.skills ?? skills.map((s) => s.name), r = job?.title ?? role ?? "this role", ok = items.filter((i) => i.confirmed_at && (i.kind === "project" || i.kind === "work" || i.kind === "volunteering"));
  return [{ kind: "you", text: "Tell me about yourself.", tip: "Who you are, one thing you did, and why you are here. About one minute." },
    ...ok.slice(0, 2).map((i): Question => ({ kind: "work", text: `Tell me about ${i.title}. What was your part?`, tip: "The problem, what you did yourself, and how you know it worked." })),
    ...asks.slice(0, 3).map((s): Question => ({ kind: "skill", text: `When did you last use ${s}, and what for?`, tip: "One real moment is better than a list. If it is new to you, say how you are learning it." })),
    { kind: "pressure", text: "Tell me about something that went wrong and what you did.", tip: "Choose a real mistake. Say what you changed afterwards." },
    { kind: "company", text: `Why do you want to work ${job?.org ? `at ${job.org}` : `as ${r}`}?`, tip: "Name one thing about their work, and what you would bring." },
    ...asks.slice(0, 1).map((s): Question => ({ kind: "exercise", text: `Here is a task about ${s}. How would you start, and what would you ask first?`, tip: "Think aloud: what you need to know, your first step, and how you would check it." })),
    { kind: "pay", text: "What salary are you hoping for?", tip: "Give a range you can explain, and say what else matters to you. Look up pay for this role first; Torch does not know it." }];
}
export type Feedback = { good: string[]; better: string[]; words: number };
/** Fixed checks on the person's own words. They cannot tell whether an answer is true or right, and the page says so. */
export function feedback(question: string, kind: Question["kind"], answer: string, items: Item[], spoken: boolean): Feedback {
  const a = clean(answer), words = a.split(/\s+/).filter(Boolean).length, parts = sentences(a), good: string[] = [], better: string[] = [], quote = (s: string) => `“${s.length > 110 ? `${s.slice(0, 107)}…` : s}”`, strong = parts.find((s) => /\bI (?:\w+ )?(built|made|wrote|created|designed|tested|fixed|changed|asked|called|planned|led|taught|sold|checked|learned|organi[sz]ed|helped|found|solved|started)\b/i.test(s)), named = items.find((i) => i.title.length > 3 && a.toLowerCase().includes(i.title.toLowerCase()));
  if (words < 25) better.push(`That is ${words} ${words === 1 ? "word" : "words"}. Add one example of something that really happened.`); else if (words > 220) better.push(`That is about ${Math.round(words / 130)} minutes of speaking. Keep the problem, what you did and how it ended.`); else good.push("It has a good length to listen to.");
  if (strong) good.push(`${quote(strong)} says clearly what you did yourself.`); else if (kind !== "pay" && kind !== "company") better.push(/\bwe\b/i.test(a) ? "You say “we”. Which part was yours? Start one sentence with “I”." : "Say one thing you did, starting with “I”, such as “I asked…” or “I changed…”.");
  if (named) good.push(`You use a real example: ${named.title}.`); else if ((kind === "work" || kind === "you") && items.some((i) => i.confirmed_at)) better.push(`You could mention ${items.find((i) => i.confirmed_at)!.title}.`);
  const result = parts.find((s) => /\b(so that|as a result|in the end|after that|since then|now (?:it|they|we)|which meant|worked|saved|learned|finished)\b/i.test(s)); if (kind !== "pay" && kind !== "exercise" && kind !== "company") { if (result) good.push(`${quote(result)} tells how it ended.`); else better.push("Say how it ended. What was different afterwards?"); }
  if (kind === "exercise") { if (/\?|\bask|need to know|first\b/i.test(a)) good.push("You start with what you need to know."); else better.push("Say what you would ask or check before you begin."); }
  if (kind === "pay") { if (/\d/.test(a)) good.push("You name a figure, so you can talk about it."); else better.push("Name a range. Without one, the other side chooses the starting point."); if (/\b(any|anything|whatever)\b/i.test(a)) better.push("“Anything” makes it hard to ask for more later."); if (!/\bbecause|based on|research|similar|experience\b/i.test(a)) better.push("Say what your figure is based on."); }
  if (kind === "company" && !/\byour|you\b/i.test(a)) better.push("Say something about them, not only about yourself.");
  const nums = [...new Set(a.match(/\d+(?:[.,]\d+)?\s?%/g) ?? [])].filter((n) => !items.some((i) => [i.did, i.proof, i.problem].join(" ").includes(n))); if (nums.length) better.push(`${nums.join(", ")} is not in the facts you saved. Say it only if you can explain where it comes from.`);
  if (spoken) { const f = a.match(/\b(um+|uh+|erm|basically|actually|you know|like)\b/gi)?.length ?? 0; if (f >= 4) better.push(`I counted ${f} filler words, such as “um” or “basically”. A short pause sounds calmer.`); }
  if (/\b(hate|stupid|useless|terrible boss)\b/i.test(a)) better.push("Keep it about the work. Hard words about others stay with the listener.");
  return { good, better: better.slice(0, 4), words };
}

/** What someone tapped or typed as a link. Only web addresses, and never with a name or password inside. */
export const webLink = (s: string) => { try { const u = new URL(s.trim()); return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.toString() : null; } catch { return null; } };
const look = (base: string, p: Record<string, string>) => `${base}?${new URLSearchParams(Object.entries(p).filter(([, v]) => v))}`;
export const searches = (role: string, place: string) => [["LinkedIn jobs", look("https://www.linkedin.com/jobs/search/", { keywords: role, location: place })], ["Indeed", look("https://www.indeed.com/jobs", { q: role, l: place })], ["Google: internships", look("https://www.google.com/search", { q: `${role} internship ${place}`.trim() })], ["Google: scholarships", look("https://www.google.com/search", { q: `scholarship ${role.replace(/^junior /i, "")} ${place}`.trim() })]] as const;
