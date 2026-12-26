import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { show } from "@/lib/minor";
import { promiseDate } from "@/lib/promise-date";
import { canMessage, isSuppressed } from "@/domain/customers";
import { queueDirect, saveTemplate, type ChannelRow } from "@/messaging/core";
import { COLS, isOpen, lockInvoice, markSent, nextAmount, owed, publicUrl, type Invoice } from "./invoices";
import { checkInvoice, type Payment } from "./payments";

/**
 * Invoice messages. The words are fixed and the figures come from the invoice, so nothing is written by AI. Every message
 * follows STOP, consent, quiet hours and channel limits, and is checked against the invoice again at the moment it is sent.
 */
type Ws = { id: string; name: string; timezone: string };
const wsOf = async (id: string) => (await q1<Ws>(`SELECT id, name, timezone FROM workspaces WHERE id=$1`, [id]))!;
const day = (iso: string) => DateTime.fromISO(iso).toFormat("d LLL yyyy");
const first = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || "";

export const TEMPLATES = {
  invoice: { name: "invoice_sent", body: "Hello {{first_name|there}}, here is {{invoice}} from {{brand}} for {{amount}}. See it and pay here: {{link}} Thank you." },
  reminder: { name: "invoice_reminder", body: "Hello {{first_name|there}}, a reminder from {{brand}}: {{amount}} for {{invoice}} is due {{due}}. See it and pay here: {{link}} If you already paid, please ignore this message." },
  receipt: { name: "payment_receipt", body: "Hello {{first_name|there}}, {{brand}} received {{amount}} for {{invoice}}. Your receipt: {{link}} Thank you." },
} as const;
/** What a person tells a customer about an order, with one tap. */
export const ORDER_TEMPLATES = {
  order_fitting: { name: "order_fitting", body: "Hello {{first_name|there}}, your order {{order}} from {{brand}} is ready for fitting. When can you come in? See your order here: {{link}} Thank you." },
  order_ready: { name: "order_ready", body: "Hello {{first_name|there}}, your order {{order}} from {{brand}} is ready. See it here, with anything still to pay: {{link}} Thank you." },
  order_out: { name: "order_out", body: "Hello {{first_name|there}}, your order {{order}} from {{brand}} is on its way to you. See it here: {{link}} Thank you." },
  order_waiting: { name: "order_waiting", body: "Hello {{first_name|there}}, your order {{order}} from {{brand}} is waiting for your answer. See it and confirm it here: {{link}} Thank you." },
} as const;
export type OrderKind = keyof typeof ORDER_TEMPLATES;
const ALL = { ...TEMPLATES, ...ORDER_TEMPLATES };
/** WhatsApp needs approved wording for messages outside the 24-hour window. Adds ours as drafts; the owner submits them. */
export async function addInvoiceTemplates(workspaceId: string, actor: string, set: Record<string, { name: string; body: string }> = TEMPLATES) {
  let n = 0;
  for (const t of Object.values(set)) if (!(await q1(`SELECT 1 FROM message_templates WHERE workspace_id=$1 AND channel='whatsapp' AND name=$2`, [workspaceId, t.name]))) { await saveTemplate(workspaceId, actor, { channel: "whatsapp", name: t.name, category: "utility", body: t.body }); n++; }
  return n;
}
type Kind = keyof typeof TEMPLATES;
const sim = (ch: ChannelRow) => (ch.provider === "simulated" ? ", simulated: nobody receives it" : "");

/** Finds a permitted way to reach the customer. Says why when there is none, so a person can use their own phone. */
async function send(c: PoolClient, ws: Ws, i: Invoice, kind: Kind | OrderKind, p: { amount: string; due: string; link: string; order?: string }): Promise<{ outboundId: string; via: string } | { reason: string }> {
  if (!i.contact_id) return { reason: "The customer was deleted" };
  const contact = (await q1<{ name: string | null; company: string | null; email: string | null; phone: string | null }>(`SELECT name, company, email, phone FROM contacts WHERE id=$1`, [i.contact_id], c))!;
  const params = { first_name: first(contact.name), invoice: i.number, brand: ws.name, ...p }, text = ALL[kind].body.replace(/\{\{([a-z_]+)(?:\|([^}]*))?\}\}/g, (_m, k: string, f?: string) => params[k as "due"] || f || "");
  const channels = await q<ChannelRow>(`SELECT * FROM messaging_channels WHERE workspace_id=$1 AND status='ready'`, [ws.id], c), why: string[] = [];
  const wa = channels.find((x) => x.channel === "whatsapp"), mail = channels.find((x) => x.channel === "email");
  const ref = { invoiceId: i.id, invoiceKind: kind, params };
  // A test invoice must never reach a real person.
  const usable = (ch: ChannelRow | undefined): ch is ChannelRow => Boolean(ch) && (!i.test || ch!.provider === "simulated");
  if (usable(wa) && contact.phone) {
    if (await isSuppressed(ws.id, "whatsapp", contact.phone, c)) return { reason: "The customer sent STOP on WhatsApp" };
    const th = await q1<{ id: string }>(`SELECT id FROM inbox_threads WHERE workspace_id=$1 AND contact_id=$2 AND channel='whatsapp' AND last_inbound_at > now() - interval '24 hours'`, [ws.id, i.contact_id], c);
    if (th) return { outboundId: await queueDirect(c, ws, wa, { contactId: i.contact_id, address: contact.phone, subject: null, body: i.kind === "quote" ? text.replace("See it and pay here", "Check it and answer here") : text, threadId: th.id, templateId: null, ...ref }), via: `WhatsApp${sim(wa)}` };
    const t = await q1<{ id: string }>(`SELECT id FROM message_templates WHERE workspace_id=$1 AND channel='whatsapp' AND name=$2 AND category='utility' AND status='approved' ORDER BY updated_at DESC LIMIT 1`, [ws.id, ALL[kind].name], c), ok = await canMessage(ws.id, i.contact_id, "whatsapp", "service", c);
    if (t && ok.ok) return { outboundId: await queueDirect(c, ws, wa, { contactId: i.contact_id, address: contact.phone, subject: null, body: text, threadId: null, templateId: t.id, ...ref }), via: `WhatsApp${sim(wa)}` };
    why.push(!ok.ok ? `WhatsApp: ${ok.reason.toLowerCase()}` : `WhatsApp: the last message is older than 24 hours and the template "${ALL[kind].name}" is not approved`);
  } else if (contact.phone) why.push("WhatsApp is not set up");
  if (usable(mail) && contact.email) {
    const ok = await canMessage(ws.id, i.contact_id, "email", "service", c);
    if (ok.ok) return { outboundId: await queueDirect(c, ws, mail, { contactId: i.contact_id, address: contact.email, subject: { invoice: `${i.number} from ${ws.name}`, reminder: `Reminder: ${i.number} from ${ws.name}`, receipt: `Receipt for ${i.number}`, order_fitting: `${p.order} is ready for fitting`, order_ready: `${p.order} is ready`, order_out: `${p.order} is on its way`, order_waiting: `${p.order} is waiting for your answer` }[kind], body: text, threadId: null, templateId: null, ...ref }), via: `email${sim(mail)}` };
    why.push(`Email: ${ok.reason.toLowerCase()}`);
  } else if (contact.email) why.push("Email is not set up");
  return { reason: why.join(". ") || "The customer has no phone number or email address" };
}
/** Text for the person's own WhatsApp, for when Torch may not or cannot send. */
export function shareText(i: Invoice, brand: string, customer: string | null) {
  const due = nextAmount(i), hello = `Hello${first(customer) ? ` ${first(customer)}` : ""}`;
  if (due <= 0 || i.status === "accepted") return `${hello}, here is ${i.kind} ${i.number} from ${brand}: ${publicUrl(i)}`;
  return `${hello}, here is ${i.kind === "quote" ? "your quote" : "your invoice"} ${i.number} from ${brand} for ${show(i.kind === "quote" ? i.total : due, i.currency)}. ${i.kind === "quote" ? "See it and answer here" : "See it and pay here"}: ${publicUrl(i)}`;
}

/** The same words for the person's own WhatsApp. */
export const orderText = (kind: OrderKind, customer: string | null, order: string, brand: string, link: string) => ORDER_TEMPLATES[kind].body.replace(/\{\{([a-z_]+)(?:\|([^}]*))?\}\}/g, (_m, k: string, f?: string) => ({ first_name: first(customer), order, brand, link })[k as "link"] || f || "");
/** Follows the same rules as every invoice message: STOP, the 24-hour window, approved wording, and never a real person for a practice order. */
export async function tellAboutOrder(workspaceId: string, invoiceId: string, kind: OrderKind, order: string) {
  const ws = await wsOf(workspaceId);
  return tx(async (c) => {
    const i = await lockInvoice(c, workspaceId, invoiceId);
    if (await q1(`SELECT 1 FROM outbound_messages WHERE invoice_id=$1 AND invoice_kind=$2 AND status IN ('queued','sending','sent','delivered','read','unclear') AND queued_at > now() - interval '1 hour'`, [i.id, kind], c)) throw new AppError("ALREADY_TOLD", "You already told the customer this in the last hour", 409);
    const r = await send(c, ws, i, kind, { amount: "", due: "", link: publicUrl(i), order });
    return "reason" in r ? { sent: false, reason: r.reason } : { sent: true, reason: null, via: r.via };
  });
}

/** Sends the current version. `message: false` only locks it and opens the link, for sharing by hand. */
export async function sendDoc(workspaceId: string, userId: string, id: string, message: boolean) {
  const ws = await wsOf(workspaceId);
  return tx(async (c) => {
    const i = await markSent(c, workspaceId, `user:${userId}`, id);
    if (!message) return { sent: false, reason: null };
    if (i.status === "paid") throw new AppError("NOTHING_DUE", "This invoice is already paid", 409);
    const r = await send(c, ws, i, "invoice", { amount: show(i.kind === "quote" ? i.total : nextAmount(i), i.currency), due: i.due_on ? `on ${day(i.due_on)}` : "now", link: publicUrl(i) });
    return "reason" in r ? { sent: false, reason: r.reason } : { sent: true, reason: null, via: r.via };
  });
}
export async function sendReceipt(paymentId: string) {
  const p = await q1<Payment & { receipts_on: boolean | null }>(`SELECT p.*, s.receipts_on FROM payments p LEFT JOIN payment_settings s ON s.workspace_id=p.workspace_id WHERE p.id=$1 AND p.status='confirmed'`, [paymentId]);
  if (!p?.invoice_id || !p.receipts_on) return;
  const ws = await wsOf(p.workspace_id);
  await tx(async (c) => {
    const i = await lockInvoice(c, p.workspace_id, p.invoice_id!), link = `${env().APP_BASE_URL.replace(/\/+$/, "")}/receipt/${p.receipt_token}`;
    if (await q1(`SELECT 1 FROM outbound_messages WHERE invoice_id=$1 AND invoice_kind='receipt' AND params->>'link'=$2`, [i.id, link], c)) return;
    await send(c, ws, i, "receipt", { amount: show(p.amount, p.currency), due: "", link });
  });
}

// ---- reminders --------------------------------------------------------------------------------------
const when = (due: string, today: string) => { const d = Math.round((Date.parse(due) - Date.parse(today)) / 86400_000); return d === 1 ? "tomorrow" : d === 0 ? "today" : d > 1 ? `on ${day(due)}` : `since ${day(due)}`; };
/** Queues at most one reminder a day for an invoice, after asking Paystack whether it was paid in the meantime. */
export async function remind(workspaceId: string, invoiceId: string, kind: "schedule" | "promise" | "manual", today: string) {
  if (!(await checkInvoice(invoiceId))) return { queued: false, reason: "Paystack did not answer, so Torch cannot be sure it is still unpaid. It tries again later." };
  const ws = await wsOf(workspaceId);
  return tx(async (c) => {
    const i = await lockInvoice(c, workspaceId, invoiceId);
    if (i.kind !== "invoice" || !isOpen(i.status) || owed(i) <= 0) return { queued: false, reason: "Nothing is owed" };
    if (i.disputed_at) return { queued: false, reason: "The invoice is disputed" };
    // Once the deposit is in, the rest is only due when the order is finished. Nobody is chased for something the shop still has to make.
    if (kind === "schedule" && !i.plan.length && Number(i.received) >= Number(i.deposit) && (await q1(`SELECT 1 FROM open_orders WHERE invoice_id=$1 AND ready_by IS NOT NULL AND status='confirmed'`, [i.id], c)) && Number(i.deposit) > 0) return { queued: false, reason: "The order is not ready yet" };
    if (await q1(`SELECT 1 FROM invoice_reminders WHERE invoice_id=$1 AND for_date=$2`, [i.id, today], c)) return { queued: false, reason: "A reminder was already handled today" };
    const r = await send(c, ws, i, "reminder", { amount: show(nextAmount(i, today), i.currency), due: i.due_on ? when(i.due_on, today) : "now", link: publicUrl(i) }), ok = "outboundId" in r;
    if (ok && i.due_on && today > i.due_on) await q(`UPDATE outbound_messages SET follow_up='overdue' WHERE id=$1`, [r.outboundId], c);
    await q(`INSERT INTO invoice_reminders(workspace_id, invoice_id, kind, for_date, status, reason, outbound_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [workspaceId, i.id, kind, today, ok ? "queued" : "not_sent", ok ? null : r.reason, ok ? r.outboundId : null], c);
    if (!ok && kind !== "manual") await notify({ workspaceId, severity: "warning", kind: "payments", message: `No reminder was sent for ${i.number}. ${r.reason}.`, entityType: "invoice", entityId: i.id }, c);
    return { queued: ok, reason: ok ? null : r.reason };
  });
}
/** Every 15 minutes, from 9:00 local time. A confirmed promise replaces the schedule until its day. */
export async function reminderTick(now = new Date()) {
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  if (stop?.value.stopped) return 0;
  let n = 0;
  for (const w of await q<{ id: string; timezone: string; days: number[] }>(`SELECT w.id, w.timezone, s.reminder_days days FROM workspaces w JOIN payment_settings s ON s.workspace_id=w.id WHERE s.reminders_on AND w.status='ACTIVE'`)) {
    const local = DateTime.fromJSDate(now, { zone: w.timezone }), today = local.toISODate()!;
    if (local.hour < 9) continue;
    const due = await q<{ id: string; kind: "schedule" | "promise" }>(`SELECT i.id, CASE WHEN p.d=$2::date THEN 'promise' ELSE 'schedule' END kind FROM invoices i LEFT JOIN LATERAL (SELECT max(promised_on) d FROM payment_promises WHERE invoice_id=i.id AND status='confirmed') p ON true
        WHERE i.workspace_id=$1 AND i.kind='invoice' AND i.status IN ('sent','part_paid') AND i.disputed_at IS NULL AND NOT EXISTS (SELECT 1 FROM invoice_reminders r WHERE r.invoice_id=i.id AND r.for_date=$2::date)
          AND (p.d=$2::date OR ((p.d IS NULL OR p.d < $2::date) AND i.sent_at < $4::timestamptz - interval '12 hours' AND ($2::date - i.due_on = ANY($3::int[]) OR EXISTS (SELECT 1 FROM jsonb_array_elements(i.plan) s WHERE (s->>'upto')::bigint > i.received AND $2::date - (s->>'on')::date = ANY($3::int[]))))) LIMIT 200`, [w.id, today, w.days, now]);
    for (const i of due) try { if ((await remind(w.id, i.id, i.kind, today)).queued) n++; } catch (e) { log("warn", "reminder failed", { invoiceId: i.id, err: (e as Error).message }); }
  }
  return n;
}
/** Checked by the message queue at the moment of sending. Returns why it must not go out, or null. */
export async function mayStillSend(c: PoolClient, m: { invoice_id: string; invoice_kind: string | null; workspace_id: string; channel: "email" | "whatsapp"; address: string }) {
  if (await isSuppressed(m.workspace_id, m.channel, m.address, c)) return "The customer asked not to be contacted";
  const i = await q1<Invoice>(`SELECT ${COLS} FROM invoices i WHERE i.id=$1 FOR SHARE`, [m.invoice_id], c);
  if (!i || i.status === "cancelled") return "The invoice was cancelled";
  if (m.invoice_kind === "reminder" && (!isOpen(i.status) || owed(i) <= 0)) return "Paid before it was sent";
  if (m.invoice_kind === "order_waiting" && i.status !== "sent") return "The customer already answered";
  if (m.invoice_kind === "reminder" && i.disputed_at) return "The invoice is disputed";
  return null;
}

// ---- promises ---------------------------------------------------------------------------------------
/** Called for every incoming message. Only suggests; the owner confirms the date before anything follows from it. */
export async function spotPromise(c: PoolClient, workspaceId: string, contactId: string, text: string) {
  const i = await q1<{ id: string; number: string; timezone: string }>(`SELECT i.id, i.number, w.timezone FROM invoices i JOIN workspaces w ON w.id=i.workspace_id WHERE i.workspace_id=$1 AND i.contact_id=$2 AND i.kind='invoice' AND i.status IN ('sent','part_paid') ORDER BY i.due_on NULLS LAST, i.created_at LIMIT 1`, [workspaceId, contactId], c);
  const d = i ? promiseDate(text, DateTime.now().setZone(i.timezone)) : null;
  if (!i || !d) return;
  await q(`INSERT INTO payment_promises(workspace_id, invoice_id, quote, promised_on) VALUES ($1,$2,$3,$4) ON CONFLICT (invoice_id) WHERE status='suggested' DO UPDATE SET quote=EXCLUDED.quote, promised_on=EXCLUDED.promised_on, created_at=now()`, [workspaceId, i.id, text.slice(0, 300), d], c);
  await notify({ workspaceId, severity: "info", kind: "payments", message: `A customer may have promised to pay ${i.number} on ${day(d)}. Confirm the date.`, entityType: "invoice", entityId: i.id }, c);
}
export async function decidePromise(workspaceId: string, userId: string, id: string, raw: unknown) {
  const b = z.object({ confirm: z.boolean(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict().parse(raw);
  const r = await q1<{ invoice_id: string }>(`UPDATE payment_promises SET status=$3, promised_on=COALESCE($4::date, promised_on), decided_by=$5 WHERE workspace_id=$1 AND id=$2 AND status='suggested' RETURNING invoice_id`, [workspaceId, id, b.confirm ? "confirmed" : "dismissed", b.date ?? null, userId]);
  if (!r) throw notFound("Promise");
  await audit({ workspaceId, actor: `user:${userId}`, action: b.confirm ? "promise.confirm" : "promise.dismiss", entityType: "invoice", entityId: r.invoice_id, metadata: { date: b.date } });
}
