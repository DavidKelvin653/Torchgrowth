import { q } from "@/lib/db";

/**
 * "Naira Recovered": real payments confirmed within seven days after a real follow-up message. Timing alone does not prove the
 * cause, so it is always shown as "paid after follow-up". Each payment counts once, for the last follow-up before it; refunds are
 * taken off when it is read. Test payments, simulated messages and messages that may not have arrived never count.
 */
export const FOLLOW_UP = { overdue: "Reminder for a late invoice", late_reply: "Reply to a customer who was kept waiting", quiet_lead: "Check-in with a quiet customer" } as const;
export type Recovered = { payment_id: string; invoice_id: string; number: string; customer: string | null; net: string; refunded: string; currency: string; paid_at: Date; source: string; recorded_name: string | null; follow_up: keyof typeof FOLLOW_UP; message: string; sent_at: Date; channel: string; thread_id: string | null };

export async function recovered(workspaceId: string, from: Date | null = null) {
  const rows = await q<Recovered>(`SELECT * FROM (SELECT DISTINCT ON (p.id) p.id payment_id, i.id invoice_id, i.number, c.name customer, p.amount-p.refunded net, p.refunded, p.currency, p.paid_at, p.source, p.recorded_name, m.follow_up, m.body message, m.sent_at, m.channel, m.thread_id
      FROM payments p JOIN invoices i ON i.id=p.invoice_id AND NOT i.test LEFT JOIN contacts c ON c.id=i.contact_id
      JOIN outbound_messages m ON m.workspace_id=p.workspace_id AND m.follow_up IS NOT NULL AND NOT m.simulated AND m.status IN ('sent','delivered','read') AND m.sent_at <= p.paid_at AND m.sent_at >= p.paid_at - interval '7 days'
        AND ((m.follow_up='overdue' AND m.invoice_id=i.id) OR (m.follow_up<>'overdue' AND m.contact_id=i.contact_id))
      WHERE p.workspace_id=$1 AND p.status='confirmed' AND p.mode<>'test' AND p.amount > p.refunded AND ($2::timestamptz IS NULL OR p.paid_at >= $2) ORDER BY p.id, m.sent_at DESC, m.id) x ORDER BY paid_at DESC`, [workspaceId, from]);
  const sums = new Map<string, { currency: string; total: number; byPaystack: number; byHand: number; payments: number }>();
  for (const r of rows) {
    const s = sums.get(r.currency) ?? { currency: r.currency, total: 0, byPaystack: 0, byHand: 0, payments: 0 };
    s.total += Number(r.net); s.payments++; if (r.source === "paystack") s.byPaystack += Number(r.net); else s.byHand += Number(r.net);
    sums.set(r.currency, s);
  }
  return { rows, totals: [...sums.values()].sort((a, b) => b.total - a.total) };
}
