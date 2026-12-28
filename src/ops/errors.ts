import { q, q1 } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import { log, redact } from "@/lib/log";

/** Leaves the kind of problem and takes out everything that could be about a person: names in quotes, numbers, addresses. */
export function scrub(text: string): string {
  return String(redact(text)).split("\n")[0]!.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "[id]").replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, "[email]").replace(/https?:\/\/([^/\s"']+)[^\s"']*/g, "https://$1/…").replace(/"[^"]*"|“[^”]*”|'[^']*'/g, "“…”").replace(/\+?\d[\d ,.-]{2,}\d/g, "#").replace(/\s+/g, " ").trim().slice(0, 240) || "No details";
}
/** Remembers a problem once, however often it happens. Never throws and never waits long. */
export async function remember(place: string, e: unknown) {
  try {
    const where = place.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "[id]").replace(/\?.*$/, "").replace(/[^/\s]{24,}/g, "[id]").slice(0, 120), message = scrub(e instanceof Error ? e.message : String(e)), id = sha256Hex(`${where}|${message}`).slice(0, 24);
    // A flood of different problems must not fill the database either.
    if (!(await q1(`UPDATE app_errors SET seen=seen+1, last_at=now(), told_at=CASE WHEN fixed_at IS NULL THEN told_at END, fixed_at=NULL WHERE id=$1 RETURNING id`, [id])))
      await q(`INSERT INTO app_errors(id, place, message) SELECT $1,$2,$3 WHERE (SELECT count(*) FROM app_errors) < 2000 ON CONFLICT (id) DO UPDATE SET seen=app_errors.seen+1, last_at=now()`, [id, where, message]);
  } catch (x) { log("error", "problem could not be saved", { err: (x as Error).message }); }
}
export type Problem = { id: string; place: string; message: string; seen: number; first_at: Date; last_at: Date };
export const problems = () => q<Problem>(`SELECT id, place, message, seen, first_at, last_at FROM app_errors WHERE fixed_at IS NULL AND last_at > now() - interval '14 days' ORDER BY last_at DESC LIMIT 50`);
export const markFixed = (id: string) => q(`UPDATE app_errors SET fixed_at=now() WHERE id=$1`, [id]);
/** What is new since the last look. Background jobs try again by themselves, so they count after the third time. */
export async function newProblems() {
  return q<Problem>(`UPDATE app_errors SET told_at=now() WHERE told_at IS NULL AND fixed_at IS NULL AND (place NOT LIKE 'job %' OR seen >= 3) RETURNING id, place, message, seen, first_at, last_at`);
}
