import { DateTime } from "luxon";

/** Goals and tasks in spoken sentences, by fixed rules. Null when the sentence is about something else. Nothing is stored here. */
export type Promise1 =
  | { do: "add"; kind: "goal" | "task"; text: string; due: string | null; /** Said in passing ("I will…"), so the person is asked first. */ sure: boolean }
  | { do: "done" | "drop"; what: string } | { do: "later"; what: string; due: string } | { do: "list"; kind: "goal" | "task" } | { do: "progress" } | { do: "advice" };
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.:;-]+|[\s,.;:!-]+$/g, "").trim();

/** A day in the sentence, as a date, and the sentence without it. */
export function dayOf(text: string, today: string): { due: string | null; rest: string } {
  const now = DateTime.fromISO(today), m = new RegExp(`\\b(?:by |on |before |for |until |this |next )*(today|tonight|tomorrow|this week|next week|${DAYS.join("|")})\\b`, "i").exec(text); if (!m) return { due: null, rest: tidy(text) };
  const w = m[1]!.toLowerCase(), i = DAYS.indexOf(w), plus = w === "today" || w === "tonight" ? 0 : w === "tomorrow" ? 1 : w === "this week" ? 7 - now.weekday : w === "next week" ? 7 : ((i + 1 - now.weekday + 7) % 7) || 7;
  return { due: now.plus({ days: plus }).toISODate(), rest: tidy(text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)) };
}
export function promiseIn(raw: string, today: string): Promise1 | null {
  const text = tidy(raw.replace(/[’`]/g, "'").replace(/[?]+$/, "").replace(/^\s*(?:(?:stop|wait|hold on|okay|ok|well|actually|hey|please|just|um|uh)[\s,.!]+)+/i, "")), t = text.toLowerCase(); if (!t || /\bremind me\b/.test(t)) return null;
  const add = (kind: "goal" | "task", s: string, sure: boolean): Promise1 | null => { const d = dayOf(s, today), x = tidy(d.rest.replace(/^(?:to|that|for) /i, "")).slice(0, 300); return x.length > 2 ? { do: "add", kind, text: x.charAt(0).toUpperCase() + x.slice(1), due: d.due, sure } : null; };
  if (/\b(how am i doing|my progress|progress (report|briefing|update)|how (was|is) my week)\b/.test(t)) return { do: "progress" };
  if (/\b(what do you (recommend|suggest|advise)|what should i (do|focus on|work on)|any (advice|suggestions?|recommendations?)|what next)\b/.test(t)) return { do: "advice" };
  const list = /\b(?:what(?:'s| is| are)(?: on)?|show(?: me)?|read(?: me)?|tell me) my (?:(?:to-?do )?list|(tasks?|to-?dos?)|(goals?))\b/.exec(t) ?? /\bwhat did i promise\b/.exec(t); if (list) return { do: "list", kind: list[2] ? "goal" : "task" };
  const ask = "(?:please |can you |could you |also )*"; let m: RegExpExecArray | null;
  if ((m = new RegExp(`^${ask}(?:my (?:new |big )?goal is|(?:set|add) (?:a |my )?(?:new )?goal)(?: to| of|:)?\\s+(.+)$`, "i").exec(text))) return add("goal", m[1]!, true);
  if ((m = new RegExp(`^${ask}(?:add|create|make|note|write down|put)(?: me)? (?:a |an |the )?(?:new )?(?:task|to-?do)(?: to| for| called|:)?\\s+(.+)$`, "i").exec(text))) return add("task", m[1]!, true);
  if ((m = new RegExp(`^${ask}(?:add|put|write) (.+?) (?:to|on|in) my (?:to-?do )?(?:list|tasks)(.*)$`, "i").exec(text))) return add("task", `${m[1]} ${m[2]}`, true);
  if ((m = /^(?:please )?(?:mark|tick off|tick|complete) (.+?)(?: as (?:done|complete|completed|finished))?$/i.exec(text)) || (m = /^(?:i(?:'ve| have)?(?: just| already)? (?:finished|done|completed|did)) (.+)$/i.exec(text)) || (m = /^(.+?) is (?:done|finished)$/i.exec(text))) return { do: "done", what: tidy(dayOf(m[1]!, today).rest) };
  if ((m = /^(?:please )?(?:move|push|shift|postpone|put off) (.+?) (?:to|until|till) (.+)$/i.exec(text)) && !/^(?:it|that|this|the reminder|my reminder)$/i.test(m[1]!)) { const d = dayOf(m[2]!, today); if (d.due && !d.rest) return { do: "later", what: tidy(m[1]!), due: d.due }; }
  if ((m = /^(?:please )?(?:remove|delete|drop|cross off|take) (.+?)(?: (?:from|off) my (?:to-?do )?(?:list|tasks|goals))$/i.exec(text)) || (m = /^(?:please )?drop (.+)$/i.exec(text))) return { do: "drop", what: tidy(m[1]!) };
  if ((m = /^(?:so |and |ok |okay )*(?:(today|tomorrow) )?(?:i will|i'll|i am going to|i'm going to|i plan to|i need to|i have to|i must) (?!be\b|not\b|think\b|see\b|try\b|know\b)(.+)$/i.exec(text))) return add("task", `${m[2]} ${m[1] ?? ""}`, false);
  return null;
}
const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.filter((w) => !["the", "and", "task", "goal", "for", "with", "that", "this", "from", "about"].includes(w)) ?? []);
/** Which of these was meant. Several that fit equally well are all given back, and the person is asked. */
export function meant<T extends { text: string }>(list: T[], what: string): T[] {
  const w = words(what); if (!w.size) return []; const s = list.map((x) => { const y = words(x.text); return { x, n: [...w].filter((k) => y.has(k)).length / w.size }; }), top = Math.max(0, ...s.map((k) => k.n)); return top < 0.5 ? [] : s.filter((k) => k.n === top).map((k) => k.x);
}
