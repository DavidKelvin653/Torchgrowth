import { q, q1 } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { publicUrl, type Invoice } from "@/payments/invoices";
import { handover, reply, setThreadStatus, threadMessages, type Ch } from "@/messaging/inbox";

/**
 * What someone with the "Own customers" role can reach: chats given to them, and those customers' orders and invoices.
 * Every read and every change starts from the assignment as it is now, so taking a chat away works at once.
 */
const me = (userId: string) => `user:${userId}`;
export async function myThread(workspaceId: string, userId: string, threadId: string) {
  const t = await q1<{ id: string; contact_id: string; channel: Ch; status: string; last_inbound_at: Date | null; waiting_since: Date | null; name: string | null; email: string | null; phone: string | null }>(
    `SELECT t.id, t.contact_id, t.channel, t.status, t.last_inbound_at, t.waiting_since, c.name, c.email, c.phone FROM inbox_threads t JOIN contacts c ON c.id=t.contact_id WHERE t.workspace_id=$1 AND t.id=$2 AND t.assigned_to=$3`, [workspaceId, threadId, me(userId)]);
  // The same answer for "not yours" and "does not exist", so nothing can be learned by trying.
  if (!t) throw notFound("Conversation");
  return t;
}
export const myThreads = (workspaceId: string, userId: string) => q<{ id: string; status: string; name: string | null; email: string | null; phone: string | null; waiting_since: Date | null; last: string | null }>(
  `SELECT t.id, t.status, c.name, c.email, c.phone, t.waiting_since, (SELECT body FROM inbox_messages m WHERE m.thread_id=t.id ORDER BY at DESC LIMIT 1) last FROM inbox_threads t JOIN contacts c ON c.id=t.contact_id WHERE t.workspace_id=$1 AND t.assigned_to=$2 ORDER BY t.waiting_since NULLS LAST, t.updated_at DESC LIMIT 200`, [workspaceId, me(userId)]);
export async function myChat(workspaceId: string, userId: string, threadId: string) {
  const t = await myThread(workspaceId, userId, threadId);
  const [messages, orders, invoices] = await Promise.all([threadMessages(workspaceId, t.id),
    q<{ number: string; status: string; step: string | null; ready_by: string | null }>(`SELECT number, status, step, to_char(ready_by,'YYYY-MM-DD') ready_by FROM open_orders WHERE workspace_id=$1 AND contact_id=$2 AND NOT test ORDER BY created_at DESC LIMIT 20`, [workspaceId, t.contact_id]),
    q<Invoice>(`SELECT * FROM invoices WHERE workspace_id=$1 AND contact_id=$2 AND NOT test AND sent_version IS NOT NULL ORDER BY created_at DESC LIMIT 20`, [workspaceId, t.contact_id])]);
  return { thread: t, messages, orders, invoices: invoices.map((i) => ({ number: i.number, status: i.status, total: Number(i.total), received: Number(i.received), currency: i.currency, url: publicUrl(i) })) };
}
export async function myReply(workspaceId: string, userId: string, threadId: string, body: string) { await myThread(workspaceId, userId, threadId); return reply(workspaceId, me(userId), threadId, body); }
export async function myStatus(workspaceId: string, userId: string, threadId: string, status: "open" | "closed") { await myThread(workspaceId, userId, threadId); await setThreadStatus(workspaceId, threadId, status); }
/** Gives the chat to the owner. After this the person can no longer see it. */
export async function giveBack(workspaceId: string, userId: string, threadId: string, reason: string) { await myThread(workspaceId, userId, threadId); await handover(workspaceId, me(userId), threadId, reason); }
export async function assertMyMedia(workspaceId: string, userId: string, messageId: string) {
  if (!(await q1(`SELECT 1 FROM inbox_threads t WHERE t.workspace_id=$1 AND t.assigned_to=$3 AND (EXISTS (SELECT 1 FROM inbox_messages m WHERE m.thread_id=t.id AND m.id=$2) OR EXISTS (SELECT 1 FROM outbound_messages o WHERE o.thread_id=t.id AND o.id=$2))`, [workspaceId, messageId, me(userId)]))) throw notFound("File");
}
