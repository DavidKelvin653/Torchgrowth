import { EMAIL, PHONE } from "@/lib/private-data";
import { careful } from "@/career/rules";

/** The fixed rules of the member network. They look at what is written and never at who somebody is. */
export const KINDS = { hiring: "A job or internship", project: "A project", creator: "A creator campaign", mentorship: "Mentoring", collaboration: "Doing something together" } as const;
export const PAY = { paid: "Paid", share: "A share of what it earns", unpaid: "Not paid" } as const;
export const WHY = { money: "It asks for money or bank details", false: "It is not true", hurtful: "It is hurtful or unsafe", spam: "It is advertising", other: "Something else" } as const;
export const STATE = { waiting: "Being checked", open: "Open", refused: "Not accepted", suspended: "Taken down", closed: "Closed" } as const;
export type Kind = keyof typeof KINDS;
export type Listing = { id: string; kind: Kind; title: string; body: string; pay: keyof typeof PAY; pay_note: string; timing: string; place: string; eligible: string; skills: string[]; closes_on: string };

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|ng|io|me|app|ly)\b\S*/i, MEDIA = /(?:^|\s)@[a-z0-9_.]{3,}/i;
/** Ways to reach somebody stay out of what everybody reads: they are for the two people who both said yes. */
export const reaches = (t: string) => Boolean(t.match(EMAIL) || t.match(PHONE) || LINK.test(t.replace(/\b(?:asp|vb|ado|ml)\.net\b|\bsocket\.io\b/gi, "")) || MEDIA.test(t) || /\b(?:whats ?app|telegram)\s*(?:me|:|\+|\d)/i.test(t));
/** What the fixed rules see in any text: fees, bank details, investing, betting, sex. */
export const warns = (t: string) => screen({ kind: "collaboration", title: t, body: "", pay: "unpaid", pay_note: "", timing: "", place: "", eligible: "", skills: [], closes_on: "" });
/** Why a person has to look at a listing first. Empty means nothing stood out, which is not a promise that it is honest. */
export function screen(l: Omit<Listing, "id">): string[] {
  const t = [l.title, l.body, l.pay_note, l.timing, l.eligible].join("\n"), out = careful(t);
  if (l.kind === "hiring" && l.pay === "unpaid") out.push("It is a job without pay.");
  if (l.pay !== "unpaid" && !l.pay_note) out.push("It does not say what it pays.");
  if (/\b(invest|investment|double your|crypto|forex|betting|loan|ponzi|referral bonus)\b/i.test(t)) out.push("It speaks of investing, lending or betting.");
  if (/\b(escort|adult content|nudes?|sugar (?:daddy|mummy|baby))\b/i.test(t)) out.push("It may be sexual.");
  if (/\b(pay|send|transfer)\b[^.\n]{0,40}\b(before|first|to (?:apply|start|join|unlock))\b/i.test(t) && !out.some((x) => x.startsWith("It asks for money"))) out.push("It may ask for money first.");
  return out;
}
const same = (a: string[], b: string[]) => { const s = new Set(b.map((x) => x.toLowerCase())); return a.filter((x) => s.has(x.toLowerCase())); };
/** Why this fits, in words that can be checked. Null when nothing does. */
export function fit(l: Pick<Listing, "kind" | "skills" | "place">, m: { skills: string[]; kinds: string[]; place: string }): string | null {
  const s = same(l.skills, m.skills), out: string[] = []; if (s.length) out.push(`uses ${s.slice(0, 3).join(", ")}`); if (m.kinds.includes(l.kind)) out.push(l.kind === "hiring" ? "is a job" : `is ${KINDS[l.kind].toLowerCase()}`);
  if (out.length && l.place && m.place && l.place.trim().toLowerCase() === m.place.trim().toLowerCase()) out.push(`is in ${l.place}`);
  return out.length ? out.join(", ") : null;
}
export const weight = (l: Pick<Listing, "kind" | "skills">, m: { skills: string[]; kinds: string[] }) => same(l.skills, m.skills).length * 2 + (m.kinds.includes(l.kind) ? 1 : 0);

/** Nobody here is connected to Torch. Each has a way that works without them. */
export const PARTNERS = {
  torchforge: { name: "TorchForge", does: "Helps to build an app or a website", ask: "What should be built, for whom, and what must work first?", fields: "Only what you write here", manual: ["Give the same brief to any developer or building tool.", "Ask for a first version that does one thing.", "Keep the code and the accounts in your own name."] },
  infarate: { name: "Infarate", does: "Ambassador, affiliate and sponsorship offers", ask: "What do you make or sell, and for which people?", fields: "Only what you write here", manual: ["List ten shops or brands your audience already buys from.", "Write to three of them yourself with one example of your work.", "Get the terms in writing before you post."] },
  workbridge: { name: "WorkBridge", does: "Local jobs, service requests and freelance work", ask: "What can you do, where, and when do you have time?", fields: "Only what you write here", manual: ["Save the roles you find under Your career, Jobs.", "Ask two former customers whether they know somebody who needs this."] },
  learnova: { name: "Learnova", does: "Learning paths for one skill", ask: "Which skill do you want to learn, and what for?", fields: "Only what you write here", manual: ["Open Your career, You. Each skill there has one exercise.", "Finish one small piece of work with the skill before you start a course."] },
  talklift: { name: "TalkLift", does: "Practice in speaking and interviews", ask: "Which conversation do you want to practise?", fields: "Only what you write here", manual: ["Open Your career, Practice. It works by voice or text.", "Ask a friend to ask you the same three questions."] },
} as const;
export type Partner = keyof typeof PARTNERS;
export const sheet = (p: Partner, need: string) => `For ${PARTNERS[p].name}\n\n${need.trim()}\n\nI brought this myself. Torch did not send it.`;
