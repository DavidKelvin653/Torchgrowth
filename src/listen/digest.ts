import { DateTime } from "luxon";
import { notify } from "@/lib/audit";
import { q, q1, tx } from "@/lib/db";
import type { Card } from "./listen";
import type { Measured } from "./outcomes";
import type { Test } from "./tests";

/** What the last seven days brought, from what is stored now. Fixed rules, no model, and nothing of it is kept a second time. */
export type Digest = { from: string; finding: { title: string; why: string; score: number } | null; found: number; posted: { place: string; on: string; link: string | null }[]; open: number; feedback: number; creators: { waiting: number; handed: number; answered: number }; few: boolean; next: string };
export function digestOf(cards: Card[], measured: Measured | null, test: Test | null, now: Date, tz: string): Digest {
  const since = DateTime.fromJSDate(now, { zone: tz }).minus({ days: 7 }), from = since.toISODate()!, fresh = (c: Card) => c.signals.some((s) => new Date(s.seen_at) >= since.toJSDate() && s.body), new7 = cards.filter(fresh), live = cards.filter((c) => c.state === "new" && c.signals.some((s) => s.body));
  const draft = (c: Card, state: string) => c.drafts.find((d) => d.state === state), posted = cards.flatMap((c) => c.drafts.filter((d) => d.state === "posted" && d.posted_on && d.posted_on >= from).map((d) => ({ place: c.place?.name ?? "Unknown place", on: d.posted_on!, link: d.link }))), people = cards.filter((c) => c.labels.includes("influencer") && !c.no_contact), best = new7.filter((c) => c.shelf !== "low" && c.factors.evidence.score >= 3 && c.state !== "left").sort((a, b) => b.score - a.score)[0];
  const unsure = live.concat(cards.filter((c) => c.state !== "new")).find((c) => draft(c, "unsure")), approved = cards.find((c) => draft(c, "approved")), first = live.find((c) => c.shelf === "first" && !c.drafts.some((d) => d.state === "posted" || d.state === "unsure"));
  const next = unsure ? `Look whether your answer to “${unsure.title}” went out.` : approved ? `Post the answer you approved for “${approved.title}”.` : first ? `Answer “${first.title}”.` : !cards.length ? "Add the first discussion." : test ? `Let the comparison run until ${test.until}.` : !measured ? "Let your website count what your answers bring." : posted.length >= 2 ? "Compare two ways of answering." : "Add new discussions, or look at your trackers.";
  return { from, finding: best ? { title: best.title, why: best.factors.relevance.why, score: best.score } : null, found: new7.length, posted, open: live.filter((c) => c.shelf !== "low" && !c.drafts.some((d) => d.state === "posted")).length, feedback: new7.filter((c) => c.labels.includes("reputation")).length,
    creators: { waiting: people.filter((c) => !c.partner).length, handed: people.filter((c) => c.partner && ["found", "proposed", "submitted"].includes(c.partner.status)).length, answered: people.filter((c) => c.partner && ["approved", "operational", "rejected"].includes(c.partner.status)).length }, few: Boolean(measured && measured.ripe < 100), next };
}

export const isQuiet = (hour: number, from: number, to: number) => from !== to && (from > to ? hour >= from || hour < to : hour >= from && hour < to);
/** One short notice in Torch, never in the quiet hours, and never when nothing happened. It names no stranger and repeats no text. */
export async function listenNotices(now = new Date()) {
  const rows = await q<{ id: string; workspace_id: string; brand: string; tz: string; quiet_from: number; quiet_to: number }>(`SELECT m.id, m.workspace_id, m.brand, w.timezone tz, m.quiet_from, m.quiet_to FROM listen_missions m JOIN workspaces w ON w.id=m.workspace_id WHERE m.state='active' AND NOT m.simulated AND w.status='ACTIVE' AND (m.notices<>'off' OR m.urgent_notices)`); let sent = 0;
  for (const r of rows) {
    const local = DateTime.fromJSDate(now, { zone: r.tz }), today = local.toISODate()!; if (isQuiet(local.hour, r.quiet_from, r.quiet_to)) continue;
    sent += await tx(async (c) => {
      const m = await q1<{ notices: string; urgent_notices: boolean; alerted_at: Date | null; last: string }>(`SELECT notices, urgent_notices, alerted_at, COALESCE(digested_on, (created_at AT TIME ZONE $2)::date)::text "last" FROM listen_missions WHERE id=$1 AND state='active' FOR UPDATE`, [r.id, r.tz], c); if (!m) return 0; let n = 0;
      if (m.urgent_notices) {
        const u = (await q1<{ n: number }>(`SELECT count(*)::int n FROM listen_cards k WHERE k.mission_id=$1 AND k.urgent AND k.state='new' AND EXISTS (SELECT 1 FROM listen_signals s WHERE s.card_id=k.id AND s.seen_at > COALESCE($2, $3::timestamptz - interval '1 day'))`, [r.id, m.alerted_at, now], c))!.n;
        if (u) { await q(`UPDATE listen_missions SET alerted_at=$2 WHERE id=$1`, [r.id, now], c); await notify({ workspaceId: r.workspace_id, severity: "warning", kind: "listen", message: `Listening for ${r.brand}: ${u === 1 ? "one urgent thing needs" : `${u} urgent things need`} a look.`, entityType: "listen_mission", entityId: r.id }, c); n++; }
      }
      const wait = m.notices === "daily" ? 1 : 7; if (m.notices === "off" || local.hour < 8 || DateTime.fromISO(today).diff(DateTime.fromISO(m.last), "days").days < wait) return n;
      const x = (await q1<{ found: number; waiting: number; approved: number }>(`SELECT (SELECT count(DISTINCT card_id) FROM listen_signals WHERE mission_id=$1 AND seen_at > $2::timestamptz - make_interval(days => $3))::int found, (SELECT count(*) FROM listen_drafts d JOIN listen_cards k ON k.id=d.card_id WHERE k.mission_id=$1 AND d.state='draft' AND k.state='new')::int waiting, (SELECT count(*) FROM listen_drafts d JOIN listen_cards k ON k.id=d.card_id WHERE k.mission_id=$1 AND (d.state='unsure' OR (d.state='approved' AND d.expires_at > $2)))::int approved`, [r.id, now, wait], c))!;
      await q(`UPDATE listen_missions SET digested_on=$2 WHERE id=$1`, [r.id, today], c); const parts = [x.found && `${x.found} new ${x.found === 1 ? "card" : "cards"}`, x.waiting && `${x.waiting} ${x.waiting === 1 ? "answer waits" : "answers wait"} for a yes`, x.approved && `${x.approved} ${x.approved === 1 ? "answer is" : "answers are"} still to be posted or checked`].filter(Boolean); if (!parts.length) return n;
      await notify({ workspaceId: r.workspace_id, severity: "info", kind: "listen", message: `Listening for ${r.brand}, ${wait === 1 ? "since yesterday" : "this week"}: ${parts.join(", ")}.`, entityType: "listen_mission", entityId: r.id }, c); return n + 1;
    });
  }
  return sent;
}
