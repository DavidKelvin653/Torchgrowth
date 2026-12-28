import { rm } from "node:fs/promises";
import { z } from "zod";
import { audit, notify } from "@/lib/audit";
import { q, q1 } from "@/lib/db";
import { log } from "@/lib/log";
import { mediaPath } from "@/messaging/meta";

/**
 * Clean-up of old customer data. Off until the owner of the business switches it on, because what is removed cannot come back.
 * It never touches money: orders, invoices and payments stay. Nobody with something open is touched. Agents have no tool for this.
 */
export const RECOMMENDED = { files: 12, chats: 24, people: 36 } as const;
const WAIT_DAYS = 7, FILES_A_NIGHT = 2000, CHATS_A_NIGHT = 5000, PEOPLE_A_NIGHT = 25;
const M = (min: number) => z.number().int().min(min).max(120).nullable();
export const RulesInput = z.object({ on: z.boolean(), files: M(3), chats: M(6), people: M(12) }).strict().refine((r) => !r.on || r.files || r.chats || r.people, "Choose at least one thing to clean up").refine((r) => !r.files || !r.chats || r.files <= r.chats, "Pictures cannot stay longer than the chat they belong to");
export type Rules = z.infer<typeof RulesInput>;
type Row = { clean_on: boolean; files_months: number | null; chats_months: number | null; people_months: number | null; starts_at: Date | null; last_run_at: Date | null; removed: Partial<Counts> };
export type Counts = { files: number; chats: number; people: number };

export async function rulesOf(ws: string) {
  const r = await q1<Row>(`SELECT clean_on, files_months, chats_months, people_months, starts_at, last_run_at, removed FROM privacy_settings WHERE workspace_id=$1`, [ws]);
  return { on: r?.clean_on ?? false, files: r ? r.files_months : RECOMMENDED.files, chats: r ? r.chats_months : RECOMMENDED.chats, people: r ? r.people_months : RECOMMENDED.people, startsAt: r?.starts_at ?? null, lastRunAt: r?.last_run_at ?? null, removed: { files: 0, chats: 0, people: 0, ...r?.removed } };
}

/** Something is still going on between the business and contact `c`. */
const BUSY = `(EXISTS (SELECT 1 FROM inbox_threads t WHERE t.contact_id=c.id AND (t.waiting_since > now() - interval '6 months' OR t.last_inbound_at > now() - interval '60 days'))
  OR EXISTS (SELECT 1 FROM open_orders o WHERE o.contact_id=c.id AND NOT o.test AND o.status NOT IN ('delivered','cancelled'))
  OR EXISTS (SELECT 1 FROM invoices i WHERE i.contact_id=c.id AND NOT i.test AND ((i.status IN ('draft','sent','part_paid') AND (i.kind='invoice' OR i.updated_at > now() - interval '6 months')) OR i.disputed_at IS NOT NULL))
  OR EXISTS (SELECT 1 FROM bookings b WHERE b.contact_id=c.id AND b.status='booked' AND b.starts_at > now() - interval '30 days')
  OR EXISTS (SELECT 1 FROM support_tickets s WHERE s.contact_id=c.id AND s.resolved_at IS NULL)
  OR EXISTS (SELECT 1 FROM deals d WHERE d.contact_id=c.id AND d.stage NOT IN ('won','lost')))`;
const FILES = `FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id JOIN contacts c ON c.id=t.contact_id WHERE t.workspace_id=$1 AND m.media_state='ready' AND m.at < now() - make_interval(months => $2) AND NOT ${BUSY}`;
const CHATS = `FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id JOIN contacts c ON c.id=t.contact_id WHERE t.workspace_id=$1 AND m.at < now() - make_interval(months => $2) AND NOT ${BUSY}`;
/** People who asked once and never bought. A customer who ever ordered, paid or won a deal stays, and so does a business partner. */
const PEOPLE = `FROM contacts c WHERE c.workspace_id=$1 AND GREATEST(c.created_at, c.last_activity_at) < now() - make_interval(months => $2) AND NOT ${BUSY} AND c.lifecycle <> 'customer'
  AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.contact_id=c.id AND NOT i.test AND i.kind='invoice') AND NOT EXISTS (SELECT 1 FROM open_orders o WHERE o.contact_id=c.id AND NOT o.test) AND NOT EXISTS (SELECT 1 FROM commerce_orders o WHERE o.contact_id=c.id)
  AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.contact_id=c.id AND d.stage='won') AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.contact_id=c.id) AND NOT EXISTS (SELECT 1 FROM partners p WHERE p.contact_id=c.id)`;

/** What would go today with these times. Counts only. */
export async function preview(ws: string, r: Pick<Rules, "files" | "chats" | "people">): Promise<Counts> {
  const n = async (from: string, months: number | null) => (months ? (await q1<{ n: number }>(`SELECT count(*)::int n ${from}`, [ws, months]))!.n : 0);
  return { files: await n(FILES, r.files), chats: await n(CHATS, r.chats), people: await n(PEOPLE, r.people) };
}

export async function saveRules(ws: string, userId: string, raw: unknown) {
  const b = RulesInput.parse(raw), before = await rulesOf(ws);
  // A week to change one's mind, again whenever something would go sooner than it did before.
  const sooner = (now: number | null, old: number | null) => now !== null && (old === null || now < old), wait = b.on && (!before.on || sooner(b.files, before.files) || sooner(b.chats, before.chats) || sooner(b.people, before.people));
  await q(`INSERT INTO privacy_settings(workspace_id, clean_on, files_months, chats_months, people_months, starts_at, set_by) VALUES ($1,$2,$3,$4,$5, CASE WHEN $6 THEN now() + make_interval(days => ${WAIT_DAYS}) END, $7)
    ON CONFLICT (workspace_id) DO UPDATE SET clean_on=$2, files_months=$3, chats_months=$4, people_months=$5, starts_at=CASE WHEN $6 THEN now() + make_interval(days => ${WAIT_DAYS}) WHEN $2 THEN privacy_settings.starts_at END, set_by=$7, updated_at=now()`, [ws, b.on, b.files, b.chats, b.people, wait, userId]);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: b.on ? "privacy.cleaning_on" : "privacy.cleaning_off", entityType: "workspace", entityId: ws, metadata: { files: b.files, chats: b.chats, people: b.people } });
  return rulesOf(ws);
}

/** One night for one business, in small steps. What does not fit waits for the next night. */
export async function cleanOne(ws: string): Promise<Counts> {
  const done: Counts = { files: 0, chats: 0, people: 0 };
  // Read again before every step: the owner may have switched it off a moment ago.
  const now = async () => { const r = await rulesOf(ws); return r.on && r.startsAt && r.startsAt <= new Date() ? r : null; };
  const wipe = async (list: { id: string }[]) => { for (const m of list) await rm(mediaPath(ws, m.id), { force: true }); };
  let r = await now(); if (!r) return done;
  if (r.files) { const l = await q<{ id: string }>(`SELECT m.id ${FILES} ORDER BY m.at LIMIT ${FILES_A_NIGHT}`, [ws, r.files]); await wipe(l); done.files = (await q(`UPDATE inbox_messages SET media_state='cleaned', media_id=NULL WHERE id=ANY($1::uuid[]) RETURNING 1`, [l.map((x) => x.id)])).length; }
  if ((r = await now())?.chats) {
    const l = await q<{ id: string; media_state: string | null }>(`SELECT m.id, m.media_state ${CHATS} ORDER BY m.at LIMIT ${CHATS_A_NIGHT}`, [ws, r.chats]); await wipe(l.filter((m) => m.media_state === "ready"));
    done.chats = (await q(`DELETE FROM inbox_messages WHERE id=ANY($1::uuid[]) RETURNING 1`, [l.map((x) => x.id)])).length;
    // The same words also stand in the copy that was sent, and in the customer's history. Which message was sent when, and what it cost, stays.
    await q(`UPDATE outbound_messages m SET body='', subject=NULL, params=NULL FROM contacts c WHERE m.workspace_id=$1 AND c.id=m.contact_id AND m.body<>'' AND m.queued_at < now() - make_interval(months => $2) AND m.status NOT IN ('queued','sending') AND NOT ${BUSY}`, [ws, r.chats]);
    await q(`DELETE FROM interactions i USING contacts c WHERE i.workspace_id=$1 AND c.id=i.contact_id AND i.kind IN ('wa_inbound','email_inbound') AND i.occurred_at < now() - make_interval(months => $2) AND NOT ${BUSY}`, [ws, r.chats]);
  }
  if ((r = await now())?.people) for (const c of await q<{ id: string }>(`SELECT c.id ${PEOPLE} ORDER BY c.created_at LIMIT ${PEOPLE_A_NIGHT}`, [ws, r.people])) {
    // Asked again for this person: they may have written a second ago.
    if (!(await now()) || !(await q1(`SELECT 1 ${PEOPLE} AND c.id=$3`, [ws, r.people, c.id]))) continue;
    await (await import("./customers")).eraseContact(ws, "system:clean-up", c.id); done.people++;
  }
  await q(`UPDATE privacy_settings SET last_run_at=now(), removed=jsonb_build_object('files', COALESCE((removed->>'files')::int,0)+$2::int, 'chats', COALESCE((removed->>'chats')::int,0)+$3::int, 'people', COALESCE((removed->>'people')::int,0)+$4::int) WHERE workspace_id=$1`, [ws, done.files, done.chats, done.people]);
  if (done.files + done.chats + done.people) await audit({ workspaceId: ws, actor: "system:clean-up", action: "privacy.cleaned", entityType: "workspace", entityId: ws, metadata: done });
  return done;
}
export async function retentionTick() {
  let n = 0;
  for (const w of await q<{ id: string; first: boolean }>(`SELECT w.id, p.last_run_at IS NULL AS first FROM privacy_settings p JOIN workspaces w ON w.id=p.workspace_id WHERE p.clean_on AND p.starts_at <= now() AND w.status='ACTIVE' ORDER BY p.last_run_at NULLS FIRST`)) {
    try { const d = await cleanOne(w.id), all = d.files + d.chats + d.people; n += all; if (w.first && all) await notify({ workspaceId: w.id, severity: "info", kind: "privacy", message: `The first clean-up is done: ${d.files} old pictures and voice notes, ${d.chats} old messages and ${d.people} people who never bought.`, entityType: "privacy" }); }
    catch (e) { log("error", "clean-up failed", { workspaceId: w.id, err: (e as Error).message }); }
  }
  // Read notices are of no use after a year. Those that stop a second notice of the same thing stay.
  await q(`DELETE FROM notifications WHERE read_at < now() - interval '12 months' AND dedupe_key IS NULL`);
  return n;
}
