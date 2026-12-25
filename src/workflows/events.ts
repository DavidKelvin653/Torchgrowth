import { q } from "@/lib/db";
import type { EventName } from "./definition";

export type Happened = { id: string; at: Date; contact_id: string | null; data: Record<string, unknown> };
const order = (col: string) => `SELECT o.id::text id, o.${col} at, o.contact_id, jsonb_build_object('number',o.number,'customer',c.name,'contactId',o.contact_id,'orderId',o.id) data FROM open_orders o LEFT JOIN contacts c ON c.id=o.contact_id WHERE o.workspace_id=$1 AND NOT o.test AND o.sample_name IS NULL AND o.${col} > $2`;
/** Read from the records themselves, so nothing else in Torch has to announce anything. Practice records never start or answer a workflow. */
const SQL: Record<EventName, string> = {
  message_received: `SELECT m.id::text id, m.at, t.contact_id, jsonb_build_object('text',left(COALESCE(m.transcript,m.body),4000),'customer',c.name,'contactId',t.contact_id,'threadId',t.id,'channel',t.channel) data FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id JOIN contacts c ON c.id=t.contact_id WHERE t.workspace_id=$1 AND m.direction='in' AND NOT m.simulated AND m.at > $2`,
  customer_added: `SELECT c.id::text id, c.created_at at, c.id contact_id, jsonb_build_object('customer',c.name,'contactId',c.id,'source',c.source) data FROM contacts c WHERE c.workspace_id=$1 AND c.created_at > $2`,
  form_submitted: `SELECT s.id::text id, s.created_at at, s.contact_id, jsonb_build_object('answers',s.answers,'customer',c.name,'contactId',s.contact_id) data FROM site_submissions s LEFT JOIN contacts c ON c.id=s.contact_id WHERE s.workspace_id=$1 AND s.created_at > $2`,
  order_confirmed: order("confirmed_at"), order_paid: order("paid_at"), order_ready: order("ready_at"), order_delivered: order("delivered_at"),
  invoice_paid: `SELECT i.id::text id, i.paid_at at, i.contact_id, jsonb_build_object('number',i.number,'customer',c.name,'contactId',i.contact_id,'invoiceId',i.id) data FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.workspace_id=$1 AND i.kind='invoice' AND NOT i.test AND i.status='paid' AND i.paid_at > $2`,
  ticket_opened: `SELECT k.id::text id, k.created_at at, k.contact_id, jsonb_build_object('subject',k.subject,'customer',c.name,'contactId',k.contact_id,'ticketId',k.id) data FROM support_tickets k LEFT JOIN contacts c ON c.id=k.contact_id WHERE k.workspace_id=$1 AND k.created_at > $2`,
};
export const happened = (workspaceId: string, name: EventName, since: Date, contactId: string | null = null, limit = 100) =>
  q<Happened>(`SELECT * FROM (${SQL[name]}) x WHERE ($3::uuid IS NULL OR x.contact_id=$3::uuid) ORDER BY x.at LIMIT $4`, [workspaceId, since, contactId, limit]);
export async function latest(workspaceId: string, name: EventName) {
  return (await q<Happened>(`SELECT * FROM (${SQL[name]}) x ORDER BY x.at DESC LIMIT 1`, [workspaceId, new Date(0)]))[0] ?? null;
}
