import { DateTime } from "luxon";

/**
 * Finds "I'll pay on Friday" in a customer's message, by fixed rules and without AI. It only suggests a date;
 * a person confirms it. Questions, refusals and claims that it is already paid are not promises.
 */
const PAY = /\b(pay|send|transfer|settle|balance|complete)\b/i, WILL = /\b(i['’]?ll|i will|we['’]?ll|we will|i go|i fit|let me|i can|we can|by|on|i promise|going to|gonna|i dey)\b/i;
const NOT = /\b(can['’]?t|cannot|won['’]?t|will not|no go|unable|refuse|already|have paid|has paid|i paid|don pay)\b|\?/i;
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"], MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function promiseDate(text: string, now: DateTime): string | null {
  for (const s of text.toLowerCase().split(/[.!\n;]+/)) {
    if (!PAY.test(s) || !WILL.test(s) || NOT.test(s)) continue;
    const today = now.startOf("day"), out = (d: DateTime) => (d.isValid && d >= today && d <= today.plus({ days: 120 }) ? d.toISODate() : null);
    if (/\b(today|tonight|this evening)\b/.test(s)) return out(today);
    if (/\b(day after tomorrow|next tomorrow)\b/.test(s)) return out(today.plus({ days: 2 }));
    if (/\b(tomorrow|tmrw|tomoro)\b/.test(s)) return out(today.plus({ days: 1 }));
    const inN = /\bin (\d{1,2}|a|two|three) (day|week)s?\b/.exec(s);
    if (inN) { const n = { a: 1, two: 2, three: 3 }[inN[1]!] ?? Number(inN[1]); return out(today.plus(inN[2] === "week" ? { weeks: n } : { days: n })); }
    const dm = /\b(\d{1,2})(?:st|nd|rd|th)?(?: of)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(s) ?? (() => { const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:st|nd|rd|th)?\b/.exec(s); return m ? [m[0], m[2], m[1]] : null; })();
    if (dm) { let d = today.set({ month: MONTHS.indexOf(dm[2]!) + 1, day: Number(dm[1]) }); if (d.isValid && d.day !== Number(dm[1])) continue; if (d < today) d = d.plus({ years: 1 }); return out(d); }
    const w = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(s) || new RegExp(`\\bon ${d.slice(0, 3)}\\b`).test(s));
    if (w >= 0) { let ahead = (w + 1 - today.weekday + 7) % 7 || 7; if (/\bnext week\b/.test(s) && ahead + today.weekday <= 7) ahead += 7; return out(today.plus({ days: ahead })); }
    const nth = /\b(?:on|by) (?:the )?(\d{1,2})(?:st|nd|rd|th)\b/.exec(s);
    if (nth) { let d = today.set({ day: 1 }).plus({ months: Number(nth[1]) < today.day ? 1 : 0 }); d = d.set({ day: Number(nth[1]) }); if (d.day === Number(nth[1])) return out(d); }
    if (/\b(month end|end of (the )?month)\b/.test(s)) return out(today.endOf("month").startOf("day"));
  }
  return null;
}
