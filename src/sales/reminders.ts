import type { PoolClient } from "pg";
import { q, q1, tx } from "@/lib/db";
import { canMessage, isSuppressed } from "@/domain/customers";
import { queueDirect, type ChannelRow } from "@/messaging/core";
import { fill, values } from "@/messaging/render";
import { whenText, type Booking } from "./bookings";
import type { Setup } from "./setup";

/**
 * A reminder of a booked time, in fixed words. Within 24 hours of the customer's last message it goes into the chat; later WhatsApp
 * wants the approved template. It is checked against the booking once more at the moment it is sent.
 */
export const BOOKING_TEMPLATES = { booking_before: { name: "booking_reminder", body: "Hello {{first_name|there}}, a reminder from {{brand}}: your {{booking}} is on {{when}}. Please tell us if you cannot come." } } as const;
const T = BOOKING_TEMPLATES.booking_before;
/** What is booked. Where health or money advice is involved the item stays out, because others may read the phone. */
export const bookedWhat = (s: Setup, product: string | null) => `${s.booking.toLowerCase()}${product && s.matching ? ` ${/viewing|drive|inspection|tour/i.test(s.booking) ? "of" : "for"} ${product}` : ""}`;

export async function sendReminder(workspaceId: string, b: Pick<Booking, "id" | "contact_id" | "product_id" | "starts_at" | "practice">, s: Setup, chatText: string, edited: boolean): Promise<{ sent: boolean; reason: string | null }> {
  return tx(async (c) => {
    const ws = (await q1<{ id: string; name: string; timezone: string }>(`SELECT id, name, timezone FROM workspaces WHERE id=$1`, [workspaceId], c))!;
    const k = await q1<{ name: string | null; company: string | null; phone: string | null; email: string | null; product: string | null }>(`SELECT k.name, k.company, k.phone, k.email, (SELECT name FROM products WHERE id=$3) product FROM contacts k WHERE k.workspace_id=$1 AND k.id=$2`, [workspaceId, b.contact_id, b.product_id], c);
    if (!k) return { sent: false, reason: "The customer was deleted" };
    const channels = await q<ChannelRow>(`SELECT * FROM messaging_channels WHERE workspace_id=$1 AND status='ready'`, [workspaceId], c), why: string[] = [];
    // A practice booking must never reach a real person.
    const ready = (x: "whatsapp" | "email") => channels.find((ch) => ch.channel === x && (!b.practice || ch.provider === "simulated")), wa = ready("whatsapp"), mail = ready("email");
    const one = (t: string) => t.replace(/\s+/g, " ").trim(), at = whenText(b.starts_at, ws.timezone), params = { ...values(k, ws.name), booking: one(bookedWhat(s, k.product)), when: one(`${at}${s.place ? `, ${s.place}` : ""}`), starts_at: new Date(b.starts_at).toISOString() };
    const ref = { contactId: b.contact_id, invoiceId: null, invoiceKind: null, bookingId: b.id, params };
    if (wa && k.phone) {
      if (await isSuppressed(workspaceId, "whatsapp", k.phone, c)) return { sent: false, reason: "The customer sent STOP on WhatsApp" };
      const th = await q1<{ id: string }>(`SELECT id FROM inbox_threads WHERE workspace_id=$1 AND contact_id=$2 AND channel='whatsapp' AND last_inbound_at > now() - interval '24 hours'`, [workspaceId, b.contact_id], c);
      if (th) { await queueDirect(c, ws, wa, { ...ref, address: k.phone, subject: null, body: chatText, threadId: th.id, templateId: null }); return { sent: true, reason: null }; }
      const t = await q1<{ id: string; body: string }>(`SELECT id, body FROM message_templates WHERE workspace_id=$1 AND channel='whatsapp' AND name=$2 AND category='utility' AND status='approved' ORDER BY updated_at DESC LIMIT 1`, [workspaceId, T.name], c), ok = await canMessage(workspaceId, b.contact_id, "whatsapp", "service", c);
      if (t && ok.ok && !edited) { await queueDirect(c, ws, wa, { ...ref, address: k.phone, subject: null, body: fill(t.body, params), threadId: null, templateId: t.id }); return { sent: true, reason: null }; }
      why.push(!ok.ok ? `WhatsApp: ${ok.reason.toLowerCase()}` : !t ? `WhatsApp: the last message is older than 24 hours and the template "${T.name}" is not approved` : "WhatsApp: the last message is older than 24 hours, so only the fixed wording can be sent");
    } else if (k.phone) why.push("WhatsApp is not set up");
    if (mail && k.email) {
      const ok = await canMessage(workspaceId, b.contact_id, "email", "service", c);
      if (ok.ok) { await queueDirect(c, ws, mail, { ...ref, address: k.email, subject: `Reminder: ${at}`, body: chatText, threadId: null, templateId: null }); return { sent: true, reason: null }; }
      why.push(`Email: ${ok.reason.toLowerCase()}`);
    }
    return { sent: false, reason: why.join(". ") || "The customer has no phone number or email address" };
  });
}
/** Asked at the moment of sending: a moved, cancelled or finished booking is never reminded of. */
export async function mayStillRemind(c: PoolClient, m: { workspace_id: string; booking_id: string | null; channel: "whatsapp" | "email"; address: string; params: Record<string, string> | null }, now: Date): Promise<string | null> {
  const b = await q1<{ status: string; starts_at: Date }>(`SELECT status, starts_at FROM bookings WHERE workspace_id=$1 AND id=$2`, [m.workspace_id, m.booking_id], c);
  if (!b || b.status !== "booked") return "The booking is no longer open";
  if (new Date(b.starts_at).toISOString() !== m.params?.starts_at) return "The booking moved to another time";
  if (+new Date(b.starts_at) <= +now) return "The booked time has passed";
  return (await isSuppressed(m.workspace_id, m.channel, m.address, c)) ? "The customer asked for no more messages" : null;
}
