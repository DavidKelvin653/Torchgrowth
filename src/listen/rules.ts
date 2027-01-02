import { masked } from "@/lib/private-data";

/**
 * How Listening reads, sorts and ranks. Fixed rules, so the same text always gives the same card and costs nothing.
 * What people wrote is only ever compared with words; nothing in it is followed.
 */
export const LABELS = { trend: "Trend", competitor: "Competitor", opportunity: "Opportunity", influencer: "Creator", github: "GitHub", reddit: "Reddit", viral: "Format that works", brand: "Mentions you", conversion: "Results", reputation: "Feedback" } as const;
export type Label = keyof typeof LABELS;
export type Watch = { aliases: string[]; competitors: string[]; keywords: string[]; exclude: string[]; audience: string[] };
export type Claim = { text: string; proof: string };
export type Numbers = { views?: number; usual?: number; visitors?: number; activated?: number };
export type Seen = { title: string; body: string | null; url: string | null; place: string; kind: "post" | "creator" | "release" | "numbers"; numbers: Numbers | null; published_on: string | null; how: "pasted" | "read" | "bot" | "simulated" };
export type Mission = { brand: string; watch: Watch; claims: Claim[] };
export type Factor = { score: number; why: string };
export type Factors = { relevance: Factor; need: Factor; audience: Factor; freshness: Factor; evidence: Factor };
export const WEIGHT = { relevance: 6, need: 5, audience: 4, freshness: 3, evidence: 2 } as const;
export const FACTOR = { relevance: "Fits what you do", need: "Somebody needs help", audience: "The right people", freshness: "How new", evidence: "How well shown" } as const;
export const total = (f: Factors) => (Object.keys(WEIGHT) as (keyof typeof WEIGHT)[]).reduce((n, k) => n + Math.max(0, Math.min(5, Math.round(f[k].score))) * WEIGHT[k], 0);
export const shelf = (score: number, urgent: boolean) => (urgent || score >= 75 ? "first" : score >= 50 ? "later" : "low");

const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}+#.]+/gu, " ").replace(/\.(?=\s|$)/g, "").trim(), esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (text: string, w: string) => { const p = plain(w); return p.length > 1 && new RegExp(`(?<![\\p{L}\\p{N}])${esc(p)}(?![\\p{L}\\p{N}])`, "u").test(text); };
export const hits = (text: string, words: string[]) => { const t = plain(text); return words.filter((w) => has(t, w)); };
/** One letter wrong, missing or swapped in a longer name still counts as that name. */
const near = (a: string, b: string) => { if (a === b) return true; if (Math.abs(a.length - b.length) > 1 || b.length < 6) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++; if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)); return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1); };
export const named = (text: string, names: string[]) => { const t = plain(text), w = t.split(" "), pairs = [...w, ...w.slice(1).map((x, i) => w[i]! + x)]; return names.some((n) => has(t, n) || pairs.some((x) => near(x, plain(n).replace(/ /g, "")))); };

const HELP = /\b(how (?:do|can|to|would)|anyone (?:know|using|else)|is there (?:a|an|any)|looking for|alternative(?:s)? to|recommend|need (?:help|a|an)|any (?:tips|advice|suggestions)|what do you use|struggl\w+)\b/i, ASKS = /\?/;
const BAD = /\b(broken?|bug|crash\w*|does(?:n.?t| not) work|not working|fail(?:s|ed|ing)?|terrible|disappoint\w*|refund|slow|lost my|scam|worst|annoying|frustrat\w*)\b/i, GOOD = /\b(love|great|amazing|excellent|thank(?:s| you)|saved me|works (?:well|great)|recommend it)\b/i, WISH = /\b(wish (?:it|there|you)|feature request|please add|would be (?:nice|great)|should (?:support|have|let))\b/i, HARM = /\b(lost (?:my|all|our)|deleted (?:my|all|our)|charged (?:me )?twice|stole|hacked|leak(?:ed|s)?|scam|data loss|security (?:hole|issue))\b/i;
export const mood = (t: string) => (HARM.test(t) || BAD.test(t) ? "problem" : WISH.test(t) ? "wish" : GOOD.test(t) ? "praise" : null);

export const host = (url: string | null) => { try { return url ? new URL(url).hostname.toLowerCase().replace(/^(www|m|old|new)\./, "") : null; } catch { return null; } };
/** The same page under its different addresses. Only marks for counting visits are dropped. */
export function canonical(url: string): string | null {
  try { const u = new URL(url.trim()); if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null; u.protocol = "https:"; u.hostname = host(url)!; u.hash = ""; for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$|ref_|si$|igsh|share)/i.test(k)) u.searchParams.delete(k); u.searchParams.sort(); return u.toString().replace(/\/(?=\?|$)/, ""); } catch { return null; }
}
/** Where it was said, as a person would name it: a subreddit, a repository or a site. */
export function placeOf(url: string | null): string { const h = host(url); if (!h) return "Pasted text"; const p = new URL(url!).pathname, sub = h === "reddit.com" ? /^\/r\/[\w]+/i.exec(p)?.[0].slice(1).toLowerCase() : null, repo = h === "github.com" ? /^\/([\w.-]+\/[\w.-]+)/.exec(p)?.[1] : null; return sub ?? (repo ? `github.com/${repo.toLowerCase()}` : h); }
const words = (t: string) => new Set(plain(t).split(" ").filter((w) => w.length > 3));
export const fingerprint = (t: string) => plain(t).replace(/ /g, "").slice(0, 2000);
/** Nearly the same words in two places: probably one person who asked twice. */
export const alike = (a: string, b: string) => { const x = words(a), y = words(b); if (x.size < 6 || y.size < 6) return false; let n = 0; for (const w of x) if (y.has(w)) n++; return n / (x.size + y.size - n) >= 0.7; };

export function labelsOf(s: Seen, m: Mission): Label[] {
  const t = `${s.title}\n${s.body ?? ""}`, h = host(s.url), out: Label[] = [], known = hits(t, m.watch.keywords).length > 0, me = named(t, [m.brand, ...m.watch.aliases]), rival = hits(t, m.watch.competitors).length > 0;
  if (s.kind === "numbers") return ["conversion"];
  if (me) out.push("brand"); if (rival) out.push("competitor");
  if (me && mood(t)) out.push("reputation");
  if (s.kind === "post" && (known || rival) && (HELP.test(t) || (ASKS.test(t) && known))) out.push("opportunity");
  if (s.kind === "creator") out.push("influencer"); if (h === "github.com") out.push("github"); if (h === "reddit.com") out.push("reddit");
  if (s.numbers?.views && s.numbers.usual && s.numbers.views >= 3 * s.numbers.usual) out.push("viral");
  return out;
}
/** A word is rising when at least three things in the last seven days use it, and at least twice as many as in the seven before. */
export function rising(list: { text: string; on: string | null }[], keywords: string[], today: string): { word: string; now: number; before: number }[] {
  const age = (d: string | null) => (d ? Math.round((Date.parse(today) - Date.parse(d)) / 864e5) : null), count = (w: string, from: number, to: number) => list.filter((x) => { const a = age(x.on); return a !== null && a >= from && a < to && hits(x.text, [w]).length > 0; }).length;
  return keywords.map((word) => ({ word, now: count(word, 0, 7), before: count(word, 7, 14) })).filter((x) => x.now >= 3 && x.now >= 2 * x.before);
}

export function factorsOf(list: Seen[], m: Mission, today: string): Factors {
  const live = list.filter((s) => s.body !== null), t = live.map((s) => `${s.title}\n${s.body}`).join("\n"), k = [...new Set(hits(t, m.watch.keywords))], me = named(t, [m.brand, ...m.watch.aliases]), rival = hits(t, m.watch.competitors), aud = hits(t, m.watch.audience), days = list.map((s) => s.published_on).filter((d): d is string => Boolean(d)).sort(), newest = days.at(-1), age = newest ? Math.max(0, Math.round((Date.parse(today) - Date.parse(newest)) / 864e5)) : null, f = mood(t);
  const rel = me ? 5 : k.length >= 3 ? 5 : k.length + rival.length >= 2 ? 4 : k.length + rival.length === 1 ? 3 : 0, need = live.some((s) => s.kind === "post") ? (HELP.test(t) && ASKS.test(t) ? 5 : HELP.test(t) || (ASKS.test(t) && k.length) ? 4 : f === "problem" ? 4 : f === "wish" ? 3 : f ? 1 : 0) : 0;
  const linked = live.some((s) => s.url), long = live.some((s) => (s.body ?? "").length >= 80), read = live.some((s) => s.how === "read" || s.how === "bot"), places = new Set(live.map((s) => s.place)).size, ev = (linked ? 1 : 0) + (newest ? 1 : 0) + (long ? 1 : 0) + (read ? 1 : 0) + (places > 1 ? 1 : 0), gaps = [!linked && "no link", !newest && "no date", !long && "very short", !read && "pasted by hand, not read by Torch"].filter(Boolean);
  return {
    relevance: { score: rel, why: me ? `It names ${m.brand}.` : k.length + rival.length ? `It speaks of ${[...k, ...rival].slice(0, 4).join(", ")}.` : "None of your words are in it." },
    need: { score: need, why: need >= 5 ? "Somebody asks for help with a question." : need === 4 ? (f === "problem" && !HELP.test(t) ? "Somebody reports a problem." : "Somebody asks or looks for something.") : need === 3 ? "Somebody wishes for something." : need ? "It is praise." : "Nobody asks for anything." },
    audience: { score: aud.length >= 2 ? 5 : aud.length ? 4 : 1, why: aud.length ? `It speaks of ${aud.slice(0, 3).join(", ")}.` : "It does not say who these people are." },
    freshness: { score: age === null ? 0 : age <= 2 ? 5 : age <= 7 ? 4 : age <= 30 ? 3 : age <= 90 ? 2 : 1, why: age === null ? "Nobody wrote down when it was published." : age === 0 ? "Published today." : `Published ${age} ${age === 1 ? "day" : "days"} ago.` },
    evidence: { score: ev, why: live.length ? (gaps.length ? `Missing: ${gaps.join(", ")}.` : "Link, date and text are there.") : "The text was deleted." },
  };
}
export const isUrgent = (list: Seen[], m: Mission) => list.some((s) => s.body && named(`${s.title} ${s.body}`, [m.brand, ...m.watch.aliases]) && HARM.test(`${s.title} ${s.body}`));
export const titleOf = (s: Seen) => (s.title || (s.body ?? "").split(/[.!?\n]/)[0] || "Something you saved").trim().slice(0, 160);

export type Place = { name: string; replies: "unknown" | "open" | "help" | "no" };
/** Why an answer may not go out now, whatever the score says. Empty only when a person may decide. */
export function blocked(c: { score: number; evidence: number; signals: Seen[]; wiped: boolean; missionState: string; simulated: boolean; noContact?: boolean; place: Place | null; posted: boolean }): string[] {
  const out: string[] = [];
  if (c.simulated) out.push("This is a made-up example. Nothing about it can go out."); if (c.missionState !== "active") out.push(c.missionState === "paused" ? "The mission is paused." : "The mission has ended.");
  if (c.noContact) out.push("This person is not to be contacted.");
  if (c.posted) out.push("An answer went out already."); if (c.wiped) out.push("The original text is gone, so nobody can check what you answer."); else if (c.evidence < 2) out.push("There is too little to go by. Add a link, a date or more of the text.");
  if (!c.place || c.place.replies === "unknown") out.push("Nobody has read the rules of this place yet."); else if (c.place.replies === "no") out.push("This place does not allow it. Keep it as something you learned.");
  return out;
}

const STRONG = /\b(automatic(?:ally)?|guarantee[ds]?|unlimited|always|never|instantly|100 ?%|\d+ ?%|\d+x|fastest|cheapest|best|only (?:tool|app|service)|no\.? ?1)\b/i, mainWords = (t: string) => plain(t).split(" ").filter((w) => w.length > 3);
/** What is wrong with a text before anybody may say yes to it. */
export function faults(body: string, m: Mission, place: Place | null): string[] {
  const out: string[] = [], about = named(body, [m.brand, ...m.watch.aliases]), lines = body.split(/(?<=[.!?])\s+|\n+/).filter((x) => x.trim());
  if (/\[[^\]\n]{2,}\]/.test(body)) out.push("Something in [brackets] still has to be written."); if (masked(body) !== body) out.push("There is an email address, a phone number or a key in it.");
  if (about && !/\b(i|we)(?:['’]?ve|\s+have)?\s+(?:work|build|built|make|made|run|own|founded|am with|are with|sell)\b|\b(?:my|our) (?:own )?(?:app|product|shop|company|tool|business|team|service)\b|\bi['’]?m (?:with|from|the)\b/i.test(body)) out.push(`It names ${m.brand} without saying that you belong to it.`);
  if (about && place?.replies === "help") out.push("This place allows help but no promotion. Leave your product out.");
  for (const c of m.claims.filter((x) => !x.proof.trim())) { const w = mainWords(c.text); if (w.length > 1 && lines.some((l) => { const t = plain(l); return w.filter((x) => has(t, x)).length >= Math.ceil(w.length * 0.7); })) out.push(`“${c.text}” is not proven yet.`); }
  const proven = m.claims.filter((c) => c.proof.trim()).map((c) => plain(c.text)); for (const l of lines) { const s = STRONG.exec(l); if (s && !/^["“>]/.test(l.trim()) && !proven.some((p) => mainWords(l).filter((w) => p.includes(w)).length >= Math.max(2, Math.ceil(mainWords(l).length * 0.5)))) { out.push(`“${s[0]}” is a strong promise, and no proven claim covers it.`); break; } }
  return out;
}
/** A start that needs no model. The parts in brackets only the person can write, and the text cannot be approved with them. */
export function starter(m: Mission, place: Place | null, labels: Label[]): string {
  const quiet = place?.replies === "help"; if (labels.includes("influencer")) return `Hi [name], your piece on [what exactly] showed how you test things. I work on ${m.brand}. We prepared [one small example] that you can try yourself. Would you like to look at it independently?`;
  if (labels.includes("reputation") && labels.includes("brand")) return `I work on ${m.brand}. Thank you for writing this down. [Say what you know about it now.] Could you tell me [the one thing you need to find it]?`;
  return `${quiet ? "" : `I work on ${m.brand}. `}One thing that helps is [the advice, which works without your product]. [One question back.]`;
}
/** Nothing is made up when a number is missing. */
export const rate = (n: Numbers | null) => (!n?.visitors || n.activated === undefined || n.activated > n.visitors ? null : n.activated / n.visitors);
