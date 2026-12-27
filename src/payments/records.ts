import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { CURRENCIES, plain } from "@/lib/minor";
import { COLS, type Invoice } from "./invoices";
import type { Payment } from "./payments";

/** Who owes what, money in and out, and files for an accountant. Test invoices and test payments are left out everywhere. */
const TODAY = `(now() AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date`;
export type ListRow = Invoice & { customer: string | null; days_late: number | null; walk_in: boolean };
export const listDocs = (workspaceId: string, view: "open" | "late" | "quotes" | "all") => q<ListRow>(`SELECT ${COLS}, c.name customer, CASE WHEN i.status IN ('sent','part_paid') AND i.kind='invoice' THEN ${TODAY} - i.due_on END days_late, EXISTS (SELECT 1 FROM open_orders o WHERE o.invoice_id=i.id AND o.walk_in) walk_in FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id
    WHERE i.workspace_id=$1 AND CASE $2 WHEN 'open' THEN i.kind='invoice' AND i.status IN ('draft','sent','part_paid') WHEN 'late' THEN i.kind='invoice' AND i.status IN ('sent','part_paid') AND i.due_on < ${TODAY} WHEN 'quotes' THEN i.kind='quote' ELSE true END ORDER BY CASE WHEN $2='late' THEN i.due_on END, i.created_at DESC LIMIT 200`, [workspaceId, view]);

export async function moneySummary(workspaceId: string) {
  const [debt, moved] = await Promise.all([
    q<{ currency: string; total: string; not_due: string; d30: string; d60: string; older: string; n: number }>(`SELECT i.currency, sum(p.amount) total, COALESCE(sum(p.amount) FILTER (WHERE p.due IS NULL OR p.due >= ${TODAY}),0) not_due, COALESCE(sum(p.amount) FILTER (WHERE p.due < ${TODAY} AND p.due >= ${TODAY}-30),0) d30,
        COALESCE(sum(p.amount) FILTER (WHERE p.due < ${TODAY}-30 AND p.due >= ${TODAY}-60),0) d60, COALESCE(sum(p.amount) FILTER (WHERE p.due < ${TODAY}-60),0) older, count(DISTINCT i.id)::int n FROM invoices i CROSS JOIN LATERAL invoice_parts(i.plan, i.total, i.received, i.due_on) p WHERE i.workspace_id=$1 AND i.kind='invoice' AND NOT i.test AND i.status IN ('sent','part_paid') AND i.total > i.received GROUP BY i.currency ORDER BY 2 DESC`, [workspaceId]),
    q<{ currency: string; money_in: string; money_out: string }>(`SELECT currency, sum(i) money_in, sum(o) money_out FROM (SELECT p.currency, p.amount-p.refunded i, 0::bigint o FROM payments p WHERE p.workspace_id=$1 AND p.status='confirmed' AND p.mode<>'test' AND NOT EXISTS (SELECT 1 FROM invoices t WHERE t.id=p.invoice_id AND t.test) AND (p.paid_at AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date >= date_trunc('month', ${TODAY})
        UNION ALL SELECT currency, 0, amount FROM expenses WHERE workspace_id=$1 AND removed_at IS NULL AND spent_on >= date_trunc('month', ${TODAY}) AND spent_on <= ${TODAY}) x GROUP BY currency ORDER BY 2 DESC`, [workspaceId]),
  ]);
  return { debt, moved };
}
export const toReview = (workspaceId: string) => q<Payment & { number: string | null }>(`SELECT p.*, i.number FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND p.status='review' ORDER BY p.created_at`, [workspaceId]);
export const openPromises = (workspaceId: string) => q<{ id: string; invoice_id: string; number: string; customer: string | null; quote: string; promised_on: string }>(`SELECT p.id, p.invoice_id, i.number, c.name customer, p.quote, to_char(p.promised_on,'YYYY-MM-DD') promised_on FROM payment_promises p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN contacts c ON c.id=i.contact_id WHERE p.workspace_id=$1 AND p.status='suggested' ORDER BY p.created_at`, [workspaceId]);

export const ExpenseInput = z.object({ spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amount: z.number().int().min(1).max(1e13), currency: z.enum(CURRENCIES), category: z.string().trim().min(1).max(60), note: z.string().trim().max(300).nullable().default(null) }).strict();
export async function addExpense(workspaceId: string, userId: string, raw: unknown) {
  const b = ExpenseInput.parse(raw);
  const r = (await q1<{ id: string }>(`INSERT INTO expenses(workspace_id, spent_on, amount, currency, category, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [workspaceId, b.spentOn, b.amount, b.currency, b.category, b.note, userId]))!;
  await audit({ workspaceId, actor: `user:${userId}`, action: "expense.add", entityType: "expense", entityId: r.id, metadata: { amount: b.amount, currency: b.currency } });
  return r;
}
// Pay and commission keep their own record of a payment. Taking out only the expense would leave them paid and the month too good.
const OWN = `CASE WHEN EXISTS (SELECT 1 FROM payroll_payments p WHERE p.expense_id=e.id AND p.voided_at IS NULL) OR EXISTS (SELECT 1 FROM staff_advances a WHERE a.expense_id=e.id AND a.voided_at IS NULL) THEN 'Payroll' WHEN EXISTS (SELECT 1 FROM commission_payouts p WHERE p.expense_id=e.id AND p.voided_at IS NULL) THEN 'Commission' END`;
export async function removeExpense(workspaceId: string, userId: string, id: string) {
  const own = await q1<{ own: string | null }>(`SELECT ${OWN} own FROM expenses e WHERE workspace_id=$1 AND id=$2 AND removed_at IS NULL`, [workspaceId, id]);
  if (own?.own) throw new AppError("OWN_RECORD", `Take this payment back in Money, ${own.own}`, 409);
  if (!(await q1(`UPDATE expenses SET removed_at=now() WHERE workspace_id=$1 AND id=$2 AND removed_at IS NULL RETURNING id`, [workspaceId, id]))) throw notFound("Expense");
  await audit({ workspaceId, actor: `user:${userId}`, action: "expense.remove", entityType: "expense", entityId: id });
}
export const listExpenses = (workspaceId: string) => q<{ id: string; spent_on: string; amount: string; currency: string; category: string; note: string | null; own: string | null }>(`SELECT id, to_char(spent_on,'YYYY-MM-DD') spent_on, amount, currency, category, note, ${OWN} own FROM expenses e WHERE workspace_id=$1 AND removed_at IS NULL ORDER BY spent_on DESC, created_at DESC LIMIT 200`, [workspaceId]);

export const SettingsInput = z.object({ remindersOn: z.boolean(), receiptsOn: z.boolean(), reminderDays: z.array(z.number().int().min(-30).max(90)).min(1).max(6), payDetails: z.string().trim().max(500).nullable() }).strict();
export async function saveSettings(workspaceId: string, userId: string, raw: unknown) {
  const b = SettingsInput.parse(raw);
  await q(`INSERT INTO payment_settings(workspace_id, reminders_on, receipts_on, reminder_days, pay_details) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (workspace_id) DO UPDATE SET reminders_on=$2, receipts_on=$3, reminder_days=$4, pay_details=$5, updated_at=now()`, [workspaceId, b.remindersOn, b.receiptsOn, [...new Set(b.reminderDays)].sort((x, y) => x - y), b.payDetails]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "payments.settings", entityType: "workspace", entityId: workspaceId, metadata: { reminders: b.remindersOn, receipts: b.receiptsOn } });
}
export const getSettings = async (workspaceId: string) => (await q1<{ reminders_on: boolean; receipts_on: boolean; reminder_days: number[]; pay_details: string | null }>(`SELECT reminders_on, receipts_on, reminder_days, pay_details FROM payment_settings WHERE workspace_id=$1`, [workspaceId])) ?? { reminders_on: false, receipts_on: false, reminder_days: [-1, 0, 3], pay_details: null };

/** A cell that starts like a formula is quoted, so opening the file can never run anything a customer typed. */
export const cell = (v: unknown) => { let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const sheet = (head: string[], rows: unknown[][]) => `\ufeff${[head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
export async function exportCsv(workspaceId: string, what: "invoices" | "payments" | "expenses") {
  if (what === "invoices") return sheet(["Number", "Customer", "Status", "Currency", "Total", "Received", "Refunded", "Owed", "Sent", "Due", "Paid"], (await q<Invoice & { customer: string | null }>(`SELECT ${COLS}, c.name customer FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.workspace_id=$1 AND i.kind='invoice' AND NOT i.test AND i.status<>'draft' ORDER BY i.created_at`, [workspaceId])).map((i) => [i.number, i.customer, i.status, i.currency, plain(i.total), plain(i.received), plain(i.refunded), plain(["sent", "part_paid"].includes(i.status) ? Math.max(0, Number(i.total) - Number(i.received)) : 0), i.sent_at, i.due_on, i.paid_at]));
  if (what === "payments") return sheet(["Date", "Invoice", "How", "Confirmed by", "Reference", "Currency", "Amount", "Refunded", "Status", "Note"], (await q<Payment & { number: string | null }>(`SELECT p.*, i.number FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND p.mode<>'test' AND COALESCE(NOT i.test, true) AND p.status IN ('confirmed','review','set_aside','void') ORDER BY p.paid_at`, [workspaceId])).map((p) => [p.paid_at, p.number, p.source, p.source === "paystack" ? "Paystack" : p.recorded_name, p.reference, p.currency, plain(p.amount), plain(p.refunded), p.status, p.reason]));
  return sheet(["Date", "Category", "Currency", "Amount", "Note"], (await q<{ spent_on: string; category: string; currency: string; amount: string; note: string | null }>(`SELECT to_char(spent_on,'YYYY-MM-DD') spent_on, category, currency, amount, note FROM expenses WHERE workspace_id=$1 AND removed_at IS NULL ORDER BY spent_on`, [workspaceId])).map((x) => [x.spent_on, x.category, x.currency, plain(x.amount), x.note]));
}
