import { DateTime } from "luxon";
import { q } from "@/lib/db";
import { NOT_BLOCKED } from "./base";
import { flags } from "./network";

/** Meetings somebody said they come to. One that no longer takes place is told as well, so that nobody goes for nothing. Nobody else learns of it. */
export type Coming = { id: string; group: string; name: string; title: string; starts: string; place: string; how: string; /** False when it was cancelled or is being checked. */ on: boolean; cancelled: boolean };
export async function meetingsOf(user: string, now = new Date()): Promise<Coming[]> {
  const f = await flags(); if (!f.events) return [];
  return q<Coming>(`SELECT e.id, e.group_id "group", g.name, e.title, e.starts_at::text starts, e.place, e.how, e.state='open' AND g.state='open' AND h.suspended_at IS NULL AND ${NOT_BLOCKED("m.id", "h.id")} "on", e.state='cancelled' cancelled FROM network_goers n JOIN network_members m ON m.id=n.member_id JOIN network_events e ON e.id=n.event_id JOIN network_groups g ON g.id=e.group_id JOIN network_members h ON h.id=e.member_id JOIN network_group_members p ON p.group_id=g.id AND p.member_id=m.id AND p.state='in' WHERE m.user_id=$1 AND m.suspended_at IS NULL AND e.starts_at > $2 ORDER BY e.starts_at LIMIT 50`, [user, now]);
}
/** What is on from now until the end of tomorrow, in the person's own time. */
export async function soonMeetings(user: string, tz: string, now = new Date()) {
  const here = DateTime.fromJSDate(now, { zone: tz }), end = here.plus({ days: 1 }).endOf("day"); return (await meetingsOf(user, now)).filter((m) => DateTime.fromJSDate(new Date(m.starts)) <= end).map((m) => { const t = DateTime.fromJSDate(new Date(m.starts), { zone: tz }); return { ...m, when: `${t.hasSame(here, "day") ? "today" : "tomorrow"} at ${t.toFormat("HH:mm")}` }; });
}
const esc = (t: string) => t.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n").replace(/\p{Cc}/gu, " ");
/** A calendar line may hold 75 bytes; a longer one goes on in the next, after a space. */
const fold = (l: string) => { const out: string[] = []; let cur = "", n = 0; for (const ch of l) { const b = Buffer.byteLength(ch); if (n + b > 73) { out.push(cur); cur = " "; n = 1; } cur += ch; n += b; } return [...out, cur].join("\r\n"); };
export function meetingFile(m: Coming, url: string, now = new Date()) {
  const f = (d: Date) => DateTime.fromJSDate(d).toUTC().toFormat("yyyyMMdd'T'HHmmss'Z'"), at = new Date(m.starts), alarm = (t: string) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(m.title)}`, `TRIGGER:${t}`, "END:VALARM"];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Torch Growth//Network//EN", "CALSCALE:GREGORIAN", "BEGIN:VEVENT", `UID:${m.id}@torch-network`, `DTSTAMP:${f(now)}`, `SEQUENCE:${Math.floor(now.getTime() / 1000)}`, `DTSTART:${f(at)}`, `DTEND:${f(new Date(at.getTime() + 3600_000))}`, `SUMMARY:${esc(m.title)}`, ...(m.place ? [`LOCATION:${esc(m.place)}`] : []), ...(m.how ? [`DESCRIPTION:${esc(m.how)}`] : []), `URL:${url}`, ...alarm("-P1D"), ...alarm("-PT1H"), "END:VEVENT", "END:VCALENDAR", ""].map(fold).join("\r\n");
}
