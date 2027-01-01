/** A day of the year as "MM-DD", without a year: birthdays and workflows that start on a date. */
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LAST = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], two = (n: number) => String(n).padStart(2, "0");
export const monthDay = (m: number, d: number): string | null => (Number.isInteger(m) && Number.isInteger(d) && m >= 1 && m <= 12 && d >= 1 && d <= LAST[m - 1]! ? `${two(m)}-${two(d)}` : null);
export const isMonthDay = (s: string) => /^\d{2}-\d{2}$/.test(s) && monthDay(+s.slice(0, 2), +s.slice(3)) !== null;
export const monthDayText = (s: string) => `${+s.slice(3)} ${MONTHS[+s.slice(0, 2) - 1]}`;

const monthOf = (w: string) => (w.length >= 3 ? MONTHS.findIndex((m) => m.toLowerCase().startsWith(w.toLowerCase()) || w.toLowerCase() === "sept" && m === "September") + 1 : 0);
/**
 * Birthdays from a list or from phone contacts. 3/5 can be May or March: when no other row of the list shows which comes first, it is left out, never guessed.
 */
export function readBirthdays(cells: string[]): (string | null)[] {
  const pair = (s: string) => { const m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](?:\d{4}|\d{2}))?$/.exec(s); return m && ([+m[1]!, +m[2]!] as const); }, all = cells.map((c) => pair(c.trim())), dayFirst = all.some((p) => p && p[0] > 12), monthFirst = all.some((p) => p && p[1] > 12);
  return cells.map((c, i) => {
    const s = c.trim().replace(/[T ]\d{1,2}:\d{2}.*$/, ""); let m = /^(?:\d{4}-?|--)(\d{2})-?(\d{2})$/.exec(s); if (m) return monthDay(+m[1]!, +m[2]!);
    if (/^\d{5}(\.\d+)?$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400_000); return monthDay(d.getUTCMonth() + 1, d.getUTCDate()); } // how Excel keeps a date
    if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[ -]+(?:of )?([a-z]+)\.?\b/i.exec(s))) return monthDay(monthOf(m[2]!), +m[1]!); if ((m = /^([a-z]+)\.? +(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(s))) return monthDay(monthOf(m[1]!), +m[2]!);
    const p = all[i]; if (!p) return null; if (p[0] === p[1]) return monthDay(p[0], p[1]); if (dayFirst === monthFirst) return null; return dayFirst ? monthDay(p[1], p[0]) : monthDay(p[0], p[1]);
  });
}
