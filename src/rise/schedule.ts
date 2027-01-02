import { DateTime } from "luxon";

/** When a routine rings. Plain sums, so a worker that was down or a clock that changed always comes to the same moments. */
export type Times = { days: number[]; wake_at: string; checkin_at?: string | null; evening_at: string | null; timezone: string };
/** The next moment after `now` at this local time on one of these days. A time that a clock change skips moves to the first one that exists. */
export function nextAt(days: number[], time: string, tz: string, now: Date): Date {
  const [hour, minute] = time.split(":").map(Number) as [number, number], local = DateTime.fromJSDate(now, { zone: tz });
  for (let i = 0; i <= 8; i++) { const d = local.startOf("day").plus({ days: i }); if (!days.includes(d.weekday)) continue; const at = d.set({ hour, minute }); if (at.toJSDate() > now) return at.toJSDate(); }
  throw new Error("No day chosen");
}
/** Longer ago than this, a sound would only confuse: the person gets a quiet note instead. */
export const LATE_MINUTES = 20, MAX_SNOOZES = 3;
export function inQuiet(at: Date, tz: string, from: string, to: string) {
  const t = DateTime.fromJSDate(at, { zone: tz }).toFormat("HH:mm"), a = from.slice(0, 5), b = to.slice(0, 5); return a === b ? false : a < b ? t >= a && t < b : t >= a || t < b;
}
const DAY = ["", "MO", "TU", "WE", "TH", "FR", "SA", "SU"];
/** A file for the phone's own calendar, which rings also when Torch is closed. It says nothing about the business. */
export function calendarFile(r: Times & { id: string; travel: string }, url: string, now = new Date()) {
  const stamp = DateTime.fromJSDate(now).toUTC().toFormat("yyyyMMdd'T'HHmmss'Z'"), event = (kind: string, time: string, title: string) => {
    const at = DateTime.fromJSDate(nextAt(r.days, time, r.timezone, now), { zone: r.timezone }), f = (d: DateTime) => d.toFormat("yyyyMMdd'T'HHmmss"), zone = r.travel === "follow" ? "" : `;TZID=${r.timezone}`;
    return ["BEGIN:VEVENT", `UID:${kind}-${r.id}@torchrise`, `DTSTAMP:${stamp}`, `SEQUENCE:${Math.floor(now.getTime() / 1000)}`, `DTSTART${zone}:${f(at)}`, `DTEND${zone}:${f(at.plus({ minutes: 10 }))}`, `RRULE:FREQ=WEEKLY;BYDAY=${[...r.days].sort().map((d) => DAY[d]).join(",")}`, `SUMMARY:${title}`, `URL:${url}`, "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${title}`, "TRIGGER:PT0M", "END:VALARM", "END:VEVENT"];
  };
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Torch Growth//TorchRise//EN", "CALSCALE:GREGORIAN", ...event("morning", r.wake_at, "TorchRise"), ...(r.checkin_at ? event("checkin", r.checkin_at, "TorchRise check-in") : []), ...(r.evening_at ? event("evening", r.evening_at, "TorchRise check-in") : []), "END:VCALENDAR", ""].join("\r\n");
}
