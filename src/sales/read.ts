import { DateTime } from "luxon";
import { plainText } from "@/messaging/questions";
import type { Field, Settings } from "./presets";

/**
 * Reads what a customer is looking for, and which time suits them, without AI. What cannot be read for certain is left out or
 * left to a person: the result is always a proposal that someone approves.
 */
export type Wish = { max: number | null; currency: string | null; want: Record<string, (string | number)[]> };
export const emptyWish = (): Wish => ({ max: null, currency: null, want: {} });
export const hasWish = (w: Wish) => w.max !== null || Object.keys(w.want).length > 0;

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const N = `(\\d{1,7}|${Object.keys(NUM).join("|")})`, num = (s: string) => NUM[s] ?? Number(s);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (s: string) => plainText(s).split(" ").filter(Boolean);
/** Words of a saved text that say something. "Lekki Phase 1" is found by "Lekki". */
const DULL = new Set("phase estate road street city town the and for with new size area state lga".split(" "));
export const telling = (s: string) => words(s).filter((w) => w.length > 1 && !DULL.has(w) && !/^\d$/.test(w));
const has = (text: string, phrase: string) => ` ${text} `.includes(` ${phrase} `);
const NOT_A_PLACE = new Set("the a an my your our this that these those good cash time full total bulk person advance stock need want case front fact mind perfect excellent order touch least most first last once all any it what which where how when nigeria naira installments instalments".split(" "));
const CUR: [RegExp, string][] = [[/₦|\bngn\b|\bnaira\b|\bn(?=\d)/i, "NGN"], [/\$|\busd\b|\bdollars?\b/i, "USD"], [/\bghs\b|\bcedis?\b/i, "GHS"], [/\bkes\b|\bksh\b/i, "KES"], [/\bzar\b|\brand\b/i, "ZAR"]];

/** The most the customer wants to pay, in the smallest unit. A bare number without a money sign or a word such as "under" is no price. */
function budget(raw: string, units: string[]): Pick<Wish, "max" | "currency"> {
  const t = raw.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1"), currency = CUR.find(([r]) => r.test(t))?.[1] ?? null;
  const re = new RegExp(`(\\b(?:under|below|less than|max(?:imum)?(?: of)?|up to|within|not more than|no more than|budget(?: is| of)?|around|about|above|over|more than|at least|from|minimum(?: of)?)\\s+)?(₦|\\$|\\b(?:ngn|usd|n|ghs|kes|ksh|zar))?\\s?(\\d+(?:\\.\\d+)?)\\s?(million|mil|m|thousand|k)?\\b(?:\\s?(naira|ngn|dollars?|usd|cedis?|rand))?(?:\\s+([a-z]+))?`, "g");
  const found: { n: number; suffix?: string }[] = [];
  for (const m of t.matchAll(re)) {
    const [, cue, sign, figure, suffix, name, next] = m;
    if (!cue && !sign && !suffix && !name && !/\bbudget\b/.test(t)) continue;
    if (cue && /above|over|more than|at least|from|minimum/.test(cue) && !/no[t]? more than/.test(cue)) { if (!/^(to|and)$/.test(next ?? "")) continue; }
    if (next && !sign && !name && units.some((u) => next === u || next === `${u}s`)) continue;
    const n = Number(figure) * (/^(million|mil|m)$/.test(suffix ?? "") ? 1e6 : /^(thousand|k)$/.test(suffix ?? "") ? 1e3 : 1);
    if (n < 1000 && !suffix && !(sign && sign !== "n") && currency !== "USD") { found.push({ n: -Number(figure) }); continue; }
    found.push({ n, suffix });
  }
  const real = found.filter((x) => x.n > 0 && x.n <= 1e11).map((x) => x.n);
  return { max: real.length ? Math.round(Math.max(...real) * 100) : null, currency: real.length ? currency : null };
}

const NEGATIVE = /\b(not|except|without|dont|do not|isnt|no longer|instead of|other than|anything but)\b/;
/** Null when the message says what is NOT wanted: a person reads that. `values` are the texts saved on the items. */
export function readWish(raw: string, st: Settings, values: Record<string, string[]>): Wish | null {
  const cleaned = raw.replace(/(\d),(?=\d{3})/g, "$1"), t = plainText(cleaned);
  if (NEGATIVE.test(t.replace(/\b(not|no) (more|less) than\b/g, "").replace(/\bnot (above|over|exceeding|up to)\b/g, ""))) return null;
  const w: Wish = { ...emptyWish(), ...budget(cleaned, st.fields.flatMap((x) => x.words)) };
  for (const x of st.fields) {
    const got = (x.type === "number" ? numbers : x.type === "year" ? years : x.type === "choice" ? choices : texts)(t, x, values[x.key] ?? []);
    if (got.length) w.want[x.key] = got;
  }
  // "in Yaba", while nothing in Yaba is saved: remembered, so other areas are never offered as if they fit.
  const place = st.fields.find((x) => x.place);
  if (place && !w.want[place.key]) { const m = /\b(?:in|at|around|near)\s+([a-z]{3,}(?:\s+(?:island|phase|estate|gra|city|heights)\b)?)/.exec(t); if (m && !NOT_A_PLACE.has(m[1]!.split(" ")[0]!) && !(m[1]! in NUM) && !DAYS.some((d) => m[1]!.startsWith(d)) && !MONTHS.some((d) => m[1] === d || m[1] === d.slice(0, 3))) w.want[place.key] = [m[1]!]; }
  return w;
}
function numbers(t: string, x: Field) {
  if (!x.words.length) return [];
  const m = new RegExp(`\\b${N}(?:\\s+(?:or|to|and)\\s+${N})?\\s*(?:${x.words.map(esc).join("|")})s?\\b`).exec(t);
  return m ? [...new Set([num(m[1]!), ...(m[2] ? [num(m[2])] : [])])] : [];
}
const years = (t: string) => [...new Set((t.match(/\b(19[89]\d|20[0-4]\d)\b/g) ?? []).map(Number))];
const choices = (t: string, x: Field) => x.options.filter((o) => [o.v, ...o.words].some((w) => has(t, plainText(w)))).map((o) => o.v);
/** All words of a saved text, or enough of it: the first word of a place ("Lekki"), any longer word of something else ("Camry"). */
function texts(t: string, x: Field, values: string[]) {
  const out = new Set<string>();
  for (const v of values) {
    const k = telling(v), said = k.filter((w) => has(t, w)); if (!said.length) continue;
    if (said.length === k.length) out.add(k.join(" ")); else if (x.place) { if (said[0] === k[0] && k[0]!.length > 2) out.add(k[0]!); } else { const long = said.filter((w) => w.length > 3); if (long.length) out.add(long.join(" ")); }
  }
  // "Toyota Camry" was said, so "Toyota" alone does not count too.
  const all = [...out].map((o) => o.split(" "));
  return all.filter((a) => !all.some((b) => b !== a && b.length > a.length && a.every((w) => b.includes(w)))).map((a) => a.join(" "));
}
/** A later message adds to or replaces what was said before. */
export const mergeWish = (was: Wish, now: Wish): Wish => ({ max: now.max ?? was.max, currency: now.currency ?? was.currency, want: { ...was.want, ...now.want } });

const WANT = /\b(want|wan|need|looking|look for|search\w*|interested|do you have|you have|una get|have you|any|available|find|get me|buy|rent|show me|what do you have|options?)\b/;
export const asksForItems = (raw: string, st: Settings) => { const t = plainText(raw); return WANT.test(t) || t.split(" ").length <= 8 || [st.item, st.items].some((x) => has(t, plainText(x))); };
/** "I am looking for a car": the kind of thing is named, and nothing else yet. */
export const namesItem = (raw: string, st: Settings) => { const t = plainText(raw); return WANT.test(t) && !unread(raw, st, {}).length && [st.item, st.items].map(plainText).some((x) => !["item", "items", "service", "services", "product", "products"].includes(x) && has(t, x)); };

const COMMON = new Set("hi hello hey good morning afternoon evening day dear sir ma madam bro sis boss oga please pls plz kindly abeg thanks thank you the a an is are am im be na e o oh sha i ive we you your yours u this that these those it its of for to in on at and or also with me us my our can could may will would do does dey want wan need like know ask tell let get got have has una love interested looking look search searching find something anything any some available show see one ones under below less than max maximum up within not more budget around about naira ngn usd dollar dollars million mil thousand k m from between price range per year month week buy rent sale lease house place there here now today tomorrow soon urgently preferably maybe kind type options option what which how much still else other nice clean affordable cheap new very really just only if by myself family send details pictures picture photos photo".split(" "));
const PHOTO = /\b(photos?|pictures?|pics?|pix|images?|snapshots?)\b/;
export const asksForPhotos = (raw: string) => PHOTO.test(plainText(raw));
/** The rest of "more pictures of the second one, please", so that the choice in it can be read. */
export const withoutPhotos = (raw: string) => plainText(raw).replace(new RegExp(PHOTO, "g"), " ").replace(/\b(send|show|share|more|some|other|of|for|clear|full|have|got|need|do|there|any)\b/g, " ");
/** Words Torch did not understand, shown to the person who approves. */
export function unread(raw: string, st: Settings, values: Record<string, string[]>) {
  const known = new Set([st.item, st.items, st.booking, ...st.fields.flatMap((x) => [x.label, ...x.words, ...x.words.map((w) => `${w}s`), ...x.options.flatMap((o) => [o.v, ...o.words]), ...(values[x.key] ?? [])])].flatMap(words));
  return [...new Set(words(raw))].filter((w) => !COMMON.has(w) && !PHOTO.test(w) && !known.has(w) && !DULL.has(w) && !(w in NUM) && !/^\d+(k|m|br|bed)?$|^n\d/.test(w));
}

// ---- times ------------------------------------------------------------------------------------------
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"], MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const BOOK = /\b(book|booking|viewing|inspection|inspect|appointment|schedule|test drive|consultation|reservation|reserve a (table|time|slot)|come (and|to) (see|look|check|view)|(see|view|visit) (it|the|this|that|your)|when can i (come|see|visit|view)|free (time|slot)|available times?)\b/;
export const asksToBook = (raw: string, st: Settings) => { const t = plainText(raw); return BOOK.test(t) || has(t, plainText(st.booking)); };
export const changesBooking = (raw: string) => /\b(reschedule|postpone|another (day|time)|different (day|time)|change (the|my|our) (time|day|date|appointment|booking|viewing|visit)|(cannot|cant|can not|wont|unable to) (come|make it|be there)|move (the|my|our) (time|day|date|appointment|booking|viewing|visit))\b/.test(plainText(raw));
export const cancels = (raw: string) => /\bcancel\w*\b/.test(plainText(raw));
export type When = { date: string | null; minutes: number | null; part: "morning" | "afternoon" | "evening" | null; unsure: boolean };
export function readWhen(raw: string, now: DateTime, hours: Settings["hours"]): When {
  const t = raw.toLowerCase().replace(/[’']/g, ""), p = plainText(raw.replace(/\b\d{1,2}[:.]\d{2}(?!\d)|\b\d{1,2}\s?[ap]\.?m\b/gi, " ")), out: When = { date: null, minutes: null, part: null, unsure: false };
  const dates = new Set<string>(), add = (d: DateTime) => { if (d.isValid) dates.add(d.toISODate()!); };
  if (/\bday after tomorrow\b/.test(p)) add(now.plus({ days: 2 })); else if (/\b(tomorrow|tmrw|tmr|tomorow|2moro)\b/.test(p)) add(now.plus({ days: 1 }));
  if (/\b(today|tonight)\b/.test(p)) add(now);
  const month = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})`;
  for (const m of [...p.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${month}\\b`, "g"))].map((x) => [x[1]!, x[2]!]).concat([...p.matchAll(new RegExp(`\\b${month} (\\d{1,2})(?:st|nd|rd|th)?\\b`, "g"))].map((x) => [x[2]!, x[1]!]))) {
    const at = (y: number) => DateTime.fromObject({ year: y, month: MONTHS.findIndex((k) => k.startsWith(m[1]!.slice(0, 3))) + 1, day: Number(m[0]) }, { zone: now.zone }), d = at(now.year); add(d.isValid && d.toISODate()! < now.toISODate()! ? at(now.year + 1) : d);
  }
  if (!dates.size) DAYS.forEach((d, i) => { if (new RegExp(`\\b(${d}|${d.slice(0, 3)}|${d.slice(0, 4)})\\b`).test(p)) { const ahead = (i + 1 - now.weekday + 7) % 7 || 7; add(now.plus({ days: ahead })); if (new RegExp(`\\b(next|upper) ${d.slice(0, 3)}`).test(p)) out.unsure = true; } });
  if (dates.size === 1) out.date = [...dates][0]!; else if (dates.size > 1) out.unsure = true;
  if (/\b\d{1,2}\s?\/\s?\d{1,2}\b/.test(t)) out.unsure = true;
  if (/\bmorning\b/.test(p) && !/\bgood morning\b/.test(p)) out.part = "morning"; else if (/\bafternoon\b/.test(p) && !/\bgood afternoon\b/.test(p)) out.part = "afternoon"; else if (/\bevening\b/.test(p) && !/\bgood evening\b/.test(p)) out.part = "evening";
  const times = new Set<number>();
  for (const m of t.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))?\s?(am|pm|a\.m|p\.m)\b/g)) { const h = Number(m[1]), n = Number(m[2] ?? 0); if (h >= 1 && h <= 12 && n < 60) times.add(((h % 12) + (m[3]![0] === "p" ? 12 : 0)) * 60 + n); }
  if (!times.size) for (const m of t.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) times.add(Number(m[1]) * 60 + Number(m[2]));
  if (/\bnoon\b/.test(p) && !times.size) times.add(720);
  if (!times.size) { const m = /\b(?:at|by|around) (\d{1,2})\b(?! ?\/)/.exec(p); if (m) { const h = Number(m[1]), open = (x: number) => hours.some((d) => x * 60 >= mins(d.from) && x * 60 < mins(d.to)), fit = [h, h + 12].filter((x) => x < 24 && open(x)); if (fit.length === 1) times.add(fit[0]! * 60); else out.unsure = true; } }
  if (times.size === 1) out.minutes = [...times][0]!; else if (times.size > 1) out.unsure = true;
  return out;
}
export const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

const PICK = new Set("i id ill will would like want wan take prefer choose pick go the one ones number no option please pls yes ok okay is it that this fine good works work for me with thanks thank you let us lets a an to see view and my choice interested in can could come when".split(" ")), ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, "1st": 1, "2nd": 2, "3rd": 3, last: -1, ...NUM };
/** "The second one": only when every word is known, and one choice remains. */
export function readPick(raw: string, n: number): number | null {
  const w = words(raw), picks = new Set<number>();
  if (!w.length || w.length > 14) return null;
  for (let i = 0; i < w.length; i++) {
    const x = w[i]!; if (x === "one" && (picks.size || ["the", "this", "that"].includes(w[i - 1] ?? ""))) continue;
    const k = /^\d$/.test(x) ? Number(x) : ORDINAL[x];
    if (k !== undefined) picks.add(k === -1 ? n : k); else if (!PICK.has(x)) return null;
  }
  const only = picks.size === 1 ? [...picks][0]! : null;
  return only !== null && only >= 1 && only <= n ? only - 1 : null;
}
