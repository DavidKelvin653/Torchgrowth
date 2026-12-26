import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { logInteraction, recordConsent, suppress, upsertContact } from "@/domain/customers";
import { getChannel, notifyHandover, type Ch } from "./core";
export type { Ch };
import { randomToken } from "@/lib/crypto";

/**
 * Unified customer inbox (email + WhatsApp), STOP handling, human handover and support tickets.
 * Inbound messages open a conversation; replies inside it are service messages to the person who wrote
 * (WhatsApp: only within 24 hours of their last message; after that only approved templates).
 */
const STOP = /^\s*(stop|unsubscribe|cancel|end|quit|stopall|opt ?out)\s*[.!]?\s*$/i;

export async function receiveInbound(workspaceId: string, channel: Ch, address: string, body: string, opts: { simulated: boolean; name?: string | null; at?: Date; /** The provider's own ID: the same message can arrive several times. */ externalId?: string; media?: { kind: "image" | "audio"; id: string } | null; /** False for a reaction, which needs no answer. */ needsReply?: boolean } = { simulated: true }) {
  const text = body.trim().slice(0, 5000);
  if (!text) throw new AppError("EMPTY", "Empty message", 422);
  const at = opts.at ?? new Date(), stops = channel === "whatsapp" && STOP.test(text), wait = opts.needsReply !== false && !stops;
  const had = opts.externalId ? await q1<{ threadId: string; contactId: string }>(`SELECT t.id "threadId", t.contact_id "contactId" FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id WHERE t.workspace_id=$1 AND t.channel=$2 AND m.external_id=$3`, [workspaceId, channel, opts.externalId]) : null;
  if (had) return { duplicate: true, ...had, stopped: false };
  return tx(async (c) => {
    const { contact } = await upsertContact(workspaceId, `inbound:${channel}`, channel === "email" ? { email: address, name: opts.name ?? null } : { phone: address, name: opts.name ?? null }, channel === "email" ? "webhook" : "whatsapp", c);
    const th = await q1<{ id: string; assigned_to: string }>(`INSERT INTO inbox_threads(workspace_id, contact_id, channel, status, last_inbound_at) VALUES ($1,$2,$3,'open',$4)
        ON CONFLICT (workspace_id, contact_id, channel) DO UPDATE SET last_inbound_at=GREATEST(inbox_threads.last_inbound_at, EXCLUDED.last_inbound_at) RETURNING id, assigned_to`, [workspaceId, contact.id, channel, at], c);
    const saved = await q1<{ id: string }>(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated, at, external_id, media_kind, media_id, media_state) VALUES ($1,'in',$2,'contact',$3,$4,$5,$6,$7,$8) ON CONFLICT (thread_id, external_id) WHERE external_id IS NOT NULL DO NOTHING RETURNING id`, [th!.id, text, opts.simulated, at, opts.externalId ?? null, opts.media?.kind ?? null, opts.media?.id ?? null, opts.media ? "waiting" : null], c);
    if (!saved) return { duplicate: true, contactId: contact.id, threadId: th!.id, stopped: false };
    // The wait starts with the first unanswered message. A new wait can alert again.
    await q(`UPDATE inbox_threads SET status='open', updated_at=now()${wait ? ", alerted_at=CASE WHEN waiting_since IS NULL THEN NULL ELSE alerted_at END, escalated_at=CASE WHEN waiting_since IS NULL THEN NULL ELSE escalated_at END, closing_alert_at=NULL, waiting_since=COALESCE(waiting_since, $2)" : ""} WHERE id=$1`, wait ? [th!.id, at] : [th!.id], c);
    await logInteraction(workspaceId, contact.id, channel === "email" ? "email_inbound" : "wa_inbound", `${opts.simulated ? "[SIMULATED] " : ""}Wrote: ${text.slice(0, 120)}`, { refType: "inbox_thread", refId: th!.id }, c);
    await (await import("@/partners/service")).partnerWrote(c, workspaceId, contact.id, contact.email, text, opts.simulated);
    let stopped = false;
    if (stops) {
      stopped = true;
      await suppress(workspaceId, "whatsapp", contact.phone!, "stop", c);
      await recordConsent(workspaceId, "contact:self", contact.id, { channel: "whatsapp", purpose: "marketing", status: "withdrawn", source: "STOP keyword", evidence: `Sent "${text.slice(0, 40)}" on WhatsApp` }, c);
      await q(`UPDATE message_enrollments e SET status='stopped', stop_reason='STOP' FROM message_sequences s WHERE s.id=e.sequence_id AND s.channel='whatsapp' AND e.contact_id=$1 AND e.status='active'`, [contact.id], c);
      await q(`UPDATE outbound_messages SET status='skipped', reason='Recipient sent STOP' WHERE contact_id=$1 AND channel='whatsapp' AND purpose='marketing' AND status='queued'`, [contact.id], c);
    }
    else { if (wait && channel === "whatsapp") await (await import("./auto-reply")).considerIn(c, workspaceId, saved.id); const { spotPromise } = await import("@/payments/reminders"); await spotPromise(c, workspaceId, contact.id, text); }
    return { duplicate: false, contactId: contact.id, threadId: th!.id, stopped };
  });
}

export async function listThreads(workspaceId: string, status?: string) {
  return q<{ id: string; channel: Ch; status: string; assigned_to: string; person: string | null; waiting_since: Date | null; handover_reason: string | null; last_inbound_at: Date | null; updated_at: Date; contact_id: string; name: string | null; email: string | null; phone: string | null; last: string | null }>(
    `SELECT t.id, t.channel, t.status, t.assigned_to, u.email person, t.waiting_since, t.handover_reason, t.last_inbound_at, t.updated_at, c.id contact_id, c.name, c.email, c.phone,
            (SELECT body FROM inbox_messages m WHERE m.thread_id=t.id ORDER BY at DESC LIMIT 1) last
       FROM inbox_threads t JOIN contacts c ON c.id=t.contact_id LEFT JOIN users u ON 'user:' || u.id = t.assigned_to WHERE t.workspace_id=$1 AND ($2::text IS NULL OR t.status=$2) ORDER BY t.waiting_since NULLS LAST, t.updated_at DESC LIMIT 100`, [workspaceId, status ?? null]);
}
/** Whether a photo went with this message and still exists. */
const PHOTO = `EXISTS (SELECT 1 FROM assets a WHERE a.id=o.photo_asset_id AND a.deleted_at IS NULL) photo`;
export async function threadMessages(workspaceId: string, threadId: string) {
  const t = await q1<{ id: string }>(`SELECT id FROM inbox_threads WHERE workspace_id=$1 AND id=$2`, [workspaceId, threadId]);
  if (!t) throw notFound("Conversation");
  // Replies that are waiting, stopped or unclear are shown too, so nobody believes a message arrived when it did not.
  return q<{ id: string; direction: string; body: string; author: string; simulated: boolean; at: Date; status: string | null; reason: string | null; auto: boolean | null; media_kind: string | null; media_state: string | null; transcript: string | null; transcript_state: string | null; transcript_parts: { t: string; u: boolean }[] | null; transcript_clear: boolean | null; transcript_note: string | null; photo: boolean }>(
    `SELECT m.id, m.direction, m.body, m.author, m.simulated, m.at, o.status, o.reason, o.auto, m.media_kind, m.media_state, m.transcript, m.transcript_state, m.transcript_parts, m.transcript_clear, m.transcript_note, ${PHOTO} FROM inbox_messages m LEFT JOIN outbound_messages o ON o.id=m.outbound_id WHERE m.thread_id=$1
     UNION ALL SELECT o.id, 'out', o.body, 'system', o.simulated, o.queued_at, o.status, o.reason, o.auto, NULL, NULL, NULL, NULL, NULL::jsonb, NULL::boolean, NULL, ${PHOTO} FROM outbound_messages o WHERE o.thread_id=$1 AND NOT EXISTS (SELECT 1 FROM inbox_messages m WHERE m.outbound_id=o.id) ORDER BY at`, [threadId]);
}

/** A reply in an open conversation (owner or approved agent action). Queued like any message and checked at send time. */
export type Photo = { assetId: string; caption: string };
export async function reply(workspaceId: string, actor: string, threadId: string, body: string, photos: Photo[] = []) {
  const text = z.string().trim().min(1).max(4000).parse(body);
  return tx(async (c) => {
    const th = await q1<{ id: string; contact_id: string; channel: Ch; last_inbound_at: Date | null; rescued: boolean }>(`SELECT id, contact_id, channel, last_inbound_at, (waiting_since IS NOT NULL AND alerted_at IS NOT NULL) rescued FROM inbox_threads WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, threadId], c);
    if (!th) throw notFound("Conversation");
    if (!th.last_inbound_at) throw new AppError("NO_INBOUND", "Replies are only for people who wrote to you", 409);
    if (th.channel === "whatsapp" && Date.now() - th.last_inbound_at.getTime() > 24 * 3600_000) throw new AppError("OUTSIDE_SERVICE_WINDOW", "More than 24 hours since their last WhatsApp message: only an approved template may be sent now", 409);
    // Several quick replies become one message, because each message can cost money.
    const auto = actor === "system:auto_reply", joined = th.channel === "whatsapp" && !auto ? await q1<{ id: string }>(`UPDATE outbound_messages SET body=body || E'\\n' || $2 WHERE id=(SELECT id FROM outbound_messages WHERE thread_id=$1 AND status='queued' AND NOT auto AND booking_id IS NULL AND photo_for IS NULL AND invoice_kind IS NULL AND template_id IS NULL AND queued_at > now() - interval '2 minutes' AND length(body) + length($2) < 4000 ORDER BY queued_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED) AND status='queued' RETURNING id`, [threadId, text], c) : null;
    // Marked now, while it is known: a reply to someone who was kept waiting, or the one check-in with a quiet customer.
    const followUp = actor === "system:follow_up" ? "quiet_lead" : th.rescued ? "late_reply" : null;
    if (joined && followUp) await q(`UPDATE outbound_messages SET follow_up=COALESCE(follow_up, $2) WHERE id=$1`, [joined.id, followUp], c);
    // Photos follow their text, one message each. Only WhatsApp takes them.
    const attach = async (id: string) => { for (const [n, p] of photos.entries()) await q(`INSERT INTO outbound_messages(workspace_id, channel, contact_id, thread_id, purpose, address, body, status, provider, simulated, token, not_before, photo_asset_id, photo_for)
        SELECT workspace_id, channel, contact_id, thread_id, purpose, address, $2, 'queued', provider, simulated, $3, not_before + make_interval(secs => $4), $5, id FROM outbound_messages WHERE id=$1 AND channel='whatsapp'`, [id, p.caption, randomToken(18).replace(/[^A-Za-z0-9_-]/g, ""), (n + 1) / 1000, p.assetId], c); };
    if (joined) { await attach(joined.id); await audit({ workspaceId, actor, action: "inbox.reply", entityType: "inbox_thread", entityId: threadId, metadata: { joined: true } }, c); return { outboundId: joined.id }; }
    const ch = await getChannel(workspaceId, th.channel);
    if (!ch) throw new AppError("CHANNEL_NOT_READY", `Set up ${th.channel} first`, 409);
    const contact = (await q1<{ email: string | null; phone: string | null }>(`SELECT email, phone FROM contacts WHERE id=$1`, [th.contact_id], c))!;
    const address = th.channel === "email" ? contact.email : contact.phone;
    if (!address) throw new AppError("NO_ADDRESS", "Contact has no address for this channel", 409);
    const r = await q1<{ id: string }>(`INSERT INTO outbound_messages(workspace_id, channel, contact_id, thread_id, purpose, address, subject, body, status, provider, simulated, token, follow_up, auto)
        VALUES ($1,$2,$3,$4,'service',$5,$6,$7,'queued',$8,$9,$10,$11,$12) RETURNING id`,
      [workspaceId, th.channel, th.contact_id, threadId, address, th.channel === "email" ? `Re: your message to ${ch.display_name}` : null, text, ch.provider, ch.provider === "simulated", randomToken(18).replace(/[^A-Za-z0-9_-]/g, ""), followUp, auto], c);
    await attach(r!.id);
    await q(`UPDATE inbox_threads SET status='pending', waiting_since=NULL, updated_at=now() WHERE id=$1`, [threadId], c);
    await audit({ workspaceId, actor, action: "inbox.reply", entityType: "inbox_thread", entityId: threadId }, c);
    return { outboundId: r!.id };
  });
}

export async function handover(workspaceId: string, actor: string, threadId: string, reason: string) {
  const r = await q1<{ id: string }>(`UPDATE inbox_threads SET assigned_to='owner', handover_reason=$3, status='open', updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, threadId, reason.slice(0, 300)]);
  if (!r) throw notFound("Conversation");
  await notifyHandover(workspaceId, `A customer conversation needs you: ${reason.slice(0, 160)}`);
  await audit({ workspaceId, actor, action: "inbox.handover", entityType: "inbox_thread", entityId: threadId, metadata: { reason } });
}
export async function setThreadStatus(workspaceId: string, threadId: string, status: "open" | "pending" | "closed", assignee?: string) {
  const person = assignee?.startsWith("user:") ? assignee.slice(5) : null;
  if (person && !(await q1(`SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2`, [workspaceId, person]))) throw notFound("Team member");
  const r = await q1(`UPDATE inbox_threads SET status=$3, waiting_since=CASE WHEN $3='closed' THEN NULL ELSE waiting_since END, assigned_to=COALESCE($4, assigned_to), handover_reason=CASE WHEN $3='closed' OR $4='agent:support' THEN NULL ELSE handover_reason END, updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, threadId, status, assignee ?? null]);
  if (!r) throw notFound("Conversation");
}

// ---- tickets --------------------------------------------------------------------------------------
export async function createTicket(workspaceId: string, actor: string, raw: unknown) {
  const i = z.object({ contactId: z.string().uuid(), threadId: z.string().uuid().nullable().default(null), subject: z.string().trim().min(1).max(160), priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"), note: z.string().trim().max(2000).optional() }).strict().parse(raw);
  if (!(await q1(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.contactId]))) throw notFound("Contact");
  if (i.threadId && !(await q1(`SELECT 1 FROM inbox_threads WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.threadId]))) throw notFound("Conversation");
  return tx(async (c) => {
    const t = await q1<{ id: string }>(`INSERT INTO support_tickets(workspace_id, contact_id, thread_id, subject, priority, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [workspaceId, i.contactId, i.threadId, i.subject, i.priority, actor], c);
    await q(`INSERT INTO support_ticket_events(ticket_id, actor, kind, body) VALUES ($1,$2,'opened',$3)`, [t!.id, actor, i.note ?? i.subject], c);
    await logInteraction(workspaceId, i.contactId, "ticket_opened", `Ticket: ${i.subject}`, { refType: "ticket", refId: t!.id }, c);
    await audit({ workspaceId, actor, action: "ticket.create", entityType: "support_ticket", entityId: t!.id }, c);
    return { id: t!.id };
  });
}
export async function updateTicket(workspaceId: string, actor: string, id: string, raw: unknown) {
  const i = z.object({ status: z.enum(["open", "pending", "resolved", "closed"]).optional(), priority: z.enum(["low", "normal", "high", "urgent"]).optional(), assignee: z.enum(["owner", "agent:support"]).optional(), note: z.string().trim().max(2000).optional() }).strict().parse(raw);
  return tx(async (c) => {
    const r = await q1<{ id: string }>(`UPDATE support_tickets SET status=COALESCE($3,status), priority=COALESCE($4,priority), assignee=COALESCE($5,assignee), updated_at=now(),
        resolved_at=CASE WHEN $3 IN ('resolved','closed') THEN now() ELSE resolved_at END WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id, i.status ?? null, i.priority ?? null, i.assignee ?? null], c);
    if (!r) throw notFound("Ticket");
    await q(`INSERT INTO support_ticket_events(ticket_id, actor, kind, body) VALUES ($1,$2,$3,$4)`, [id, actor, i.status ? `status:${i.status}` : "update", i.note ?? [i.status, i.priority, i.assignee].filter(Boolean).join(", ")], c);
  });
}
export const listTickets = (workspaceId: string, status?: string) => q<{ id: string; subject: string; status: string; priority: string; assignee: string; created_at: Date; updated_at: Date; contact_id: string; name: string | null; email: string | null; phone: string | null }>(
  `SELECT t.id, t.subject, t.status, t.priority, t.assignee, t.created_at, t.updated_at, c.id contact_id, c.name, c.email, c.phone FROM support_tickets t JOIN contacts c ON c.id=t.contact_id
    WHERE t.workspace_id=$1 AND ($2::text IS NULL OR t.status=$2) ORDER BY array_position(ARRAY['urgent','high','normal','low'], t.priority), t.updated_at DESC LIMIT 200`, [workspaceId, status ?? null]);
