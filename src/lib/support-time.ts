import { DateTime } from "luxon";

export type SupportHours = { days: number[]; opens: string; closes: string; timezone: string; /** Answer within this many open hours. */ replyHours: number };
/** The moment an answer is due: only hours in which support is open count. */
export function answerBy(from: Date, h: SupportHours): Date {
  let left = h.replyHours * 60, d = DateTime.fromJSDate(from, { zone: h.timezone });
  const at = (day: DateTime, t: string) => { const [hour, minute] = t.split(":").map(Number); return day.startOf("day").set({ hour, minute }); };
  for (let k = 0; k < 400; k++, d = d.plus({ days: 1 }).startOf("day")) {
    if (!h.days.includes(d.weekday)) continue;
    const a = DateTime.max(d, at(d, h.opens)), b = at(d, h.closes), room = b.diff(a, "minutes").minutes;
    if (room <= 0) continue; if (room >= left) return a.plus({ minutes: left }).toJSDate(); left -= room;
  }
  return d.toJSDate();
}
const DAY = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const daysText = (days: number[]) => {
  const l = [...new Set(days)].sort((a, b) => a - b), run = l.length > 2 && l.at(-1)! - l[0]! === l.length - 1;
  return l.length === 7 ? "every day" : run ? `${DAY[l[0]! - 1]} to ${DAY[l.at(-1)! - 1]}` : l.map((d) => DAY[d - 1]).join(", ");
};
export const promiseText = (h: SupportHours) => `We answer within ${h.replyHours === 1 ? "1 hour" : `${h.replyHours} hours`} while we are open: ${daysText(h.days)}, ${h.opens} to ${h.closes}.`;
