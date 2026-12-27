import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { randomToken } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { MAX_PARTS, nextDue, planNow, planProblem, stepsOf, type Step } from "@/lib/instalments";
import { CURRENCIES } from "@/lib/minor";

/**
 * Quotes and invoices. A version is locked when it is sent (also by a database trigger); a correction is a new version.
 * What has been paid belongs to the invoice, so it carries over to the corrected version.
 */
const Amount = z.number().int().min(0).max(1e13);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Choose a real date");
export const Content = z.object({
  items: z.array(z.object({ name: z.string().trim().min(1).max(160), quantity: z.number().int().min(1).max(100000), unitPrice: Amount, productId: z.string().uuid().nullable().default(null) }).strict()).min(1, "Add at least one item").max(50),
  discount: Amount.default(0), delivery: Amount.default(0),
  /** Hundredths of a percent: 750 is 7.5%. */
  taxRate: z.number().int().min(0).max(5000).default(0),
  deposit: Amount.default(0), dueOn: Day.nullable().default(null), note: z.string().trim().max(1000).nullable().default(null),
  /** Agreed parts after the deposit. With parts, dueOn is the day of the deposit. */
  plan: z.array(z.object({ on: Day, amount: Amount.min(1) }).strict()).max(MAX_PARTS).default([]),
}).strict();
export type ContentT = z.infer<typeof Content>;
export const DocInput = z.object({ kind: z.enum(["quote", "invoice"]), contactId: z.string().uuid(), currency: z.enum(CURRENCIES), test: z.boolean().default(false), content: Content,
  source: z.object({ type: z.enum(["thread", "order", "deal"]), id: z.string().uuid() }).strict().nullable().default(null) }).strict();

export type InvoiceStatus = "draft" | "sent" | "part_paid" | "paid" | "cancelled" | "refunded" | "accepted" | "declined";
export type Invoice = { id: string; workspace_id: string; kind: "quote" | "invoice"; number: string; contact_id: string | null; test: boolean; status: InvoiceStatus; current_version: number; sent_version: number | null; currency: string; total: string; deposit: string; received: string; refunded: string; due_on: string | null; plan: Step[]; disputed_at: Date | null; source_type: string | null; source_id: string | null; public_token: string; order_state: string | null; created_by: string; created_at: Date; sent_at: Date | null; paid_at: Date | null };
/** Dates as text, so a due date never shifts with a time zone. */
export const COLS = `i.*, to_char(i.due_on,'YYYY-MM-DD') due_on`;

export function totals(c: ContentT) {
  const subtotal = c.items.reduce((n, i) => n + i.quantity * i.unitPrice, 0);
  if (!Number.isSafeInteger(subtotal) || subtotal > 1e13) throw new AppError("TOO_LARGE", "The total is too large", 422);
  if (c.discount > subtotal) throw new AppError("BAD_DISCOUNT", "The discount is larger than the items", 422);
  const tax = Math.round(((subtotal - c.discount) * c.taxRate) / 10000), total = subtotal - c.discount + tax + c.delivery;
  if (c.deposit > total) throw new AppError("BAD_DEPOSIT", "The deposit is larger than the total", 422);
  const bad = planProblem(c, total); if (bad) throw new AppError("BAD_PLAN", bad, 422);
  return { subtotal, tax, total };
}
export const owed = (i: Pick<Invoice, "total" | "received">) => Math.max(0, Number(i.total) - Number(i.received));
/** With agreed parts, the day of the first part that is not paid. */
const dueOf = (c: ContentT, received = 0) => (c.plan.length ? nextDue(stepsOf(c), received) : c.dueOn);
/** What the next payment should be: the rest of the deposit first, then the balance. With agreed parts: all that is due by today, and at least the next part. */
export const nextAmount = (i: Pick<Invoice, "total" | "received" | "deposit" | "plan">, today = new Date().toISOString().slice(0, 10)) => { if (i.plan.length) return Math.min(owed(i), planNow(i.plan, Number(i.received), today)); const got = Number(i.received), dep = Number(i.deposit); return got < dep ? Math.min(dep - got, owed(i)) : owed(i); };
export const isOpen = (s: string) => s === "sent" || s === "part_paid";
export const publicUrl = (i: Pick<Invoice, "public_token">) => `${env().APP_BASE_URL.replace(/\/+$/, "")}/i/${i.public_token}`;
export const token = () => randomToken(24).replace(/[^A-Za-z0-9_-]/g, "");

async function nextNumber(c: PoolClient, workspaceId: string, kind: "quote" | "invoice") {
  const col = kind === "quote" ? "next_quote" : "next_invoice";
  const r = await q1<{ n: number }>(`INSERT INTO payment_settings(workspace_id, ${col}) VALUES ($1,2) ON CONFLICT (workspace_id) DO UPDATE SET ${col}=payment_settings.${col}+1 RETURNING ${col}-1 n`, [workspaceId], c);
  return `${kind === "quote" ? "QUO" : "INV"}-${String(r!.n).padStart(4, "0")}`;
}
export async function insertDoc(c: PoolClient, workspaceId: string, actor: string, d: { kind: "quote" | "invoice"; contactId: string | null; currency: string; test: boolean; content: ContentT; sourceType: string | null; sourceId: string | null; /** Only for example orders, so they never use up a real number. */ number?: string }) {
  const t = totals(d.content);
  const r = (await q1<{ id: string }>(`INSERT INTO invoices(workspace_id, kind, number, contact_id, test, currency, total, deposit, due_on, source_type, source_id, public_token, created_by, plan) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [workspaceId, d.kind, d.number ?? await nextNumber(c, workspaceId, d.kind), d.contactId, d.test, d.currency, t.total, d.content.deposit, dueOf(d.content), d.sourceType, d.sourceId, token(), actor, JSON.stringify(stepsOf(d.content))], c))!;
  await q(`INSERT INTO invoice_versions(invoice_id, version, content, subtotal, tax, total, created_by) VALUES ($1,1,$2,$3,$4,$5,$6)`, [r.id, JSON.stringify(d.content), t.subtotal, t.tax, t.total, actor], c);
  await audit({ workspaceId, actor, action: `${d.kind}.create`, entityType: "invoice", entityId: r.id, metadata: { total: t.total, currency: d.currency } }, c);
  return r.id;
}
async function checkRefs(c: PoolClient, workspaceId: string, b: { contactId: string; content: ContentT; source?: { type: string; id: string } | null }) {
  if (!(await q1(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, b.contactId], c))) throw notFound("Customer");
  const ids = [...new Set(b.content.items.flatMap((i) => (i.productId ? [i.productId] : [])))];
  if (ids.length && (await q(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=ANY($2::uuid[])`, [workspaceId, ids], c)).length !== ids.length) throw notFound("Product");
  if (b.source) { const table = { thread: "inbox_threads", order: "commerce_orders", deal: "deals" }[b.source.type as "thread"]; if (!(await q1(`SELECT 1 FROM ${table} WHERE workspace_id=$1 AND id=$2`, [workspaceId, b.source.id], c))) throw notFound("Source"); }
}
export async function createDoc(workspaceId: string, actor: string, raw: unknown) {
  const b = DocInput.parse(raw);
  if (b.kind === "invoice" && !b.test) await (await import("@/domain/plan-limits")).assertRoom(workspaceId, "invoices");
  return tx(async (c) => { await checkRefs(c, workspaceId, b); return { id: await insertDoc(c, workspaceId, actor, { ...b, sourceType: b.source?.type ?? null, sourceId: b.source?.id ?? null }) }; });
}
export async function lockInvoice(c: PoolClient, workspaceId: string, id: string) {
  const i = await q1<Invoice>(`SELECT ${COLS} FROM invoices i WHERE i.workspace_id=$1 AND i.id=$2 FOR UPDATE`, [workspaceId, id], c);
  if (!i) throw notFound("Invoice");
  return i;
}
/** Changes the draft. When the current version was already sent, a new version starts and the customer keeps seeing the old one until this is sent. */
export async function saveDoc(workspaceId: string, actor: string, id: string, raw: unknown) {
  return tx((c) => saveDocIn(c, workspaceId, actor, id, raw));
}
export async function saveDocIn(c: PoolClient, workspaceId: string, actor: string, id: string, raw: unknown) {
    const content = Content.parse(raw), i = await lockInvoice(c, workspaceId, id);
    if (["cancelled", "refunded", "paid", "accepted", "declined"].includes(i.status)) throw new AppError("CLOSED", `This ${i.kind} is ${i.status} and can no longer change`, 409);
    if (i.contact_id) await checkRefs(c, workspaceId, { contactId: i.contact_id, content });
    const t = totals(content), fresh = i.sent_version === i.current_version, v = fresh ? i.current_version + 1 : i.current_version;
    if (t.total < Number(i.received)) throw new AppError("BELOW_PAID", "The new total is less than what was already paid. Record a refund first.", 409);
    if (fresh) await q(`INSERT INTO invoice_versions(invoice_id, version, content, subtotal, tax, total, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, v, JSON.stringify(content), t.subtotal, t.tax, t.total, actor], c);
    else await q(`UPDATE invoice_versions SET content=$3, subtotal=$4, tax=$5, total=$6, created_by=$7 WHERE invoice_id=$1 AND version=$2`, [id, v, JSON.stringify(content), t.subtotal, t.tax, t.total, actor], c);
    await q(`UPDATE invoices SET current_version=$2, updated_at=now() ${i.sent_version === null ? ", total=$3, deposit=$4, due_on=$5, plan=$6" : ""} WHERE id=$1`, i.sent_version === null ? [id, v, t.total, content.deposit, dueOf(content), JSON.stringify(stepsOf(content))] : [id, v], c);
    await audit({ workspaceId, actor, action: `${i.kind}.save`, entityType: "invoice", entityId: id, metadata: { version: v, total: t.total } }, c);
    return { id, version: v };
}
/** Makes the current version the one the customer sees, and locks it. */
export async function markSent(c: PoolClient, workspaceId: string, actor: string, id: string) {
  const i = await lockInvoice(c, workspaceId, id);
  if (["cancelled", "refunded", "declined"].includes(i.status)) throw new AppError("CLOSED", `This ${i.kind} is ${i.status}`, 409);
  // Example orders never had a customer. They stay practice, and nothing can be sent for them.
  if (!i.contact_id && !(i.test && i.number.startsWith("SAMPLE-"))) throw new AppError("NO_CUSTOMER", "The customer was deleted", 409);
  if (i.sent_version === i.current_version) return i;
  const v = (await q1<{ content: unknown; total: string }>(`SELECT content, total FROM invoice_versions WHERE invoice_id=$1 AND version=$2`, [id, i.current_version], c))!, content = Content.parse(v.content);
  if (Number(v.total) <= 0) throw new AppError("NOTHING_DUE", "The total is zero", 422);
  if (Number(v.total) < Number(i.received)) throw new AppError("BELOW_PAID", "The new total is less than what was already paid", 409);
  await q(`UPDATE invoice_versions SET sent_at=now() WHERE invoice_id=$1 AND version=$2`, [id, i.current_version], c);
  const u = (await q1<Invoice>(`UPDATE invoices i SET sent_version=current_version, total=$2, deposit=$3, due_on=$4, plan=$5, sent_at=now(), updated_at=now(), status=CASE WHEN received=0 THEN 'sent' WHEN received < $2 THEN 'part_paid' ELSE 'paid' END WHERE id=$1 RETURNING ${COLS}`, [id, v.total, content.deposit, dueOf(content, Number(i.received)), JSON.stringify(stepsOf(content))], c))!;
  await audit({ workspaceId, actor, action: `${i.kind}.send`, entityType: "invoice", entityId: id, metadata: { version: i.current_version } }, c);
  await (await import("./commission")).syncSale(c, id);
  return u;
}
export async function cancelDoc(workspaceId: string, actor: string, id: string) {
  return tx((c) => cancelDocIn(c, workspaceId, actor, id));
}
export async function cancelDocIn(c: PoolClient, workspaceId: string, actor: string, id: string) {
    const i = await lockInvoice(c, workspaceId, id);
    if (Number(i.received) > Number(i.refunded)) throw new AppError("HAS_PAYMENTS", "Money was received for this invoice. Refund it before cancelling.", 409);
    if (["paid", "refunded", "cancelled"].includes(i.status)) throw new AppError("CLOSED", `This ${i.kind} is already ${i.status}`, 409);
    await q(`UPDATE invoices SET status='cancelled', updated_at=now() WHERE id=$1`, [id], c);
    await audit({ workspaceId, actor, action: `${i.kind}.cancel`, entityType: "invoice", entityId: id }, c);
    await (await import("@/orders/orders")).docChanged(c, i, "cancelled", actor);
    await (await import("./commission")).syncSale(c, id);
}
/** A dispute stops reminders until a person clears it. */
export async function setDisputed(workspaceId: string, actor: string, id: string, on: boolean) {
  const r = await q1(`UPDATE invoices SET disputed_at=CASE WHEN $3 THEN COALESCE(disputed_at, now()) END, updated_at=now() WHERE workspace_id=$1 AND id=$2 AND kind='invoice' RETURNING id`, [workspaceId, id, on]);
  if (!r) throw notFound("Invoice");
  await audit({ workspaceId, actor, action: on ? "invoice.dispute" : "invoice.dispute_cleared", entityType: "invoice", entityId: id });
}
/** One invoice per accepted quote, with the same items and prices. */
export async function invoiceFromQuote(workspaceId: string, actor: string, quoteId: string) {
  return tx((c) => invoiceFromQuoteIn(c, workspaceId, actor, quoteId));
}
export async function invoiceFromQuoteIn(c: PoolClient, workspaceId: string, actor: string, quoteId: string, dueOn: string | null = null) {
    const i = await lockInvoice(c, workspaceId, quoteId);
    if (i.kind !== "quote" || i.status !== "accepted") throw new AppError("NOT_ACCEPTED", "The customer has not accepted this quote", 409);
    const made = await q1<{ id: string }>(`SELECT id FROM invoices WHERE source_type='quote' AND source_id=$1`, [quoteId], c);
    if (made) return { id: made.id };
    const v = (await q1<{ content: unknown }>(`SELECT content FROM invoice_versions WHERE invoice_id=$1 AND version=$2`, [quoteId, i.sent_version], c))!, q0 = Content.parse(v.content);
    return { id: await insertDoc(c, workspaceId, actor, { kind: "invoice", contactId: i.contact_id, currency: i.currency, test: i.test, content: { ...q0, dueOn: q0.plan.length ? q0.dueOn : dueOn }, sourceType: "quote", sourceId: quoteId, number: i.number.startsWith("SAMPLE-") ? `${i.number}-INV` : undefined }) };
}
/** For a sale at the counter, where there may be no customer record. */
export async function counterInvoice(c: PoolClient, workspaceId: string, actor: string, currency: string, content: ContentT) {
  const id = await insertDoc(c, workspaceId, actor, { kind: "invoice", contactId: null, currency, test: false, content, sourceType: null, sourceId: null });
  await q(`UPDATE invoice_versions SET sent_at=now() WHERE invoice_id=$1`, [id], c);
  if (!(await q1(`UPDATE invoices SET status='sent', sent_version=1, sent_at=now() WHERE id=$1 AND total > 0 RETURNING id`, [id], c))) throw new AppError("NOTHING_DUE", "The total is zero", 422);
  return id;
}

// ---- what the customer sees ------------------------------------------------------------------------
export async function publicDoc(tokenValue: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(tokenValue)) return null;
  const i = await q1<Invoice & { today: string; brand: string; customer: string | null; has_email: boolean; content: unknown; subtotal: string; tax: string; pay_details: string | null; can_pay: boolean; order_number: string | null; address: string | null; pay_token: string | null; order_status: string | null; order_step: string | null; ready_by: string | null; courier: string | null; sent_out_at: Date | null }>(
    `SELECT ${COLS}, to_char(now() AT TIME ZONE w.timezone,'YYYY-MM-DD') today, w.name brand, c.name customer, c.email IS NOT NULL has_email, v.content, v.subtotal, v.tax, s.pay_details, EXISTS (SELECT 1 FROM payment_accounts a WHERE a.workspace_id=i.workspace_id AND a.status='connected' AND a.mode=CASE WHEN i.test THEN 'test' ELSE 'live' END) can_pay, o.number order_number, o.address, n.public_token pay_token, o.status order_status, o.step order_step, to_char(o.ready_by,'YYYY-MM-DD') ready_by, o.courier, o.sent_out_at
       FROM invoices i JOIN workspaces w ON w.id=i.workspace_id AND w.status='ACTIVE' JOIN invoice_versions v ON v.invoice_id=i.id AND v.version=i.sent_version LEFT JOIN contacts c ON c.id=i.contact_id LEFT JOIN payment_settings s ON s.workspace_id=i.workspace_id LEFT JOIN open_orders o ON (i.kind='quote' AND o.quote_id=i.id) OR (i.kind='invoice' AND o.invoice_id=i.id) LEFT JOIN invoices n ON i.kind='quote' AND n.id=o.invoice_id WHERE i.public_token=$1`, [tokenValue]);
  return i ? { ...i, content: Content.parse(i.content) } : null;
}
export async function answerQuote(tokenValue: string, accept: boolean) {
  const found = await q1<{ id: string; workspace_id: string; number: string }>(`SELECT id, workspace_id, number FROM invoices WHERE public_token=$1 AND kind='quote'`, [tokenValue]);
  const orders = await import("@/orders/orders");
  try {
    return await tx(async (c) => {
      const r = await q1<{ id: string; workspace_id: string; number: string }>(`UPDATE invoices SET status=$2, updated_at=now() WHERE public_token=$1 AND kind='quote' AND status='sent' RETURNING id, workspace_id, number`, [tokenValue, accept ? "accepted" : "declined"], c);
      if (!r) throw new AppError("ALREADY_ANSWERED", "This quote was already answered or withdrawn", 409);
      await audit({ workspaceId: r.workspace_id, actor: "customer:link", action: accept ? "quote.accepted" : "quote.declined", entityType: "invoice", entityId: r.id }, c);
      if (accept) await orders.customerConfirmed(c, r.workspace_id, r.id); else await orders.docChanged(c, { id: r.id, kind: "quote" }, "declined", "customer:link");
      return r;
    });
  } catch (e) {
    if (e instanceof AppError && e.code === "OUT_OF_STOCK" && found) { await notify({ workspaceId: found.workspace_id, severity: "danger", kind: "orders", message: `A customer tried to confirm ${found.number}, but ${e.message.charAt(0).toLowerCase()}${e.message.slice(1)}. Contact them with another option.`, entityType: "invoice", entityId: found.id }); throw new AppError(e.code, `${e.message}. Please ask the shop for another option.`, 409); }
    throw e;
  }
}

export async function getDoc(workspaceId: string, id: string) {
  const i = await q1<Invoice & { customer: string | null; email: string | null; phone: string | null }>(`SELECT ${COLS}, c.name customer, c.email, c.phone FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.workspace_id=$1 AND i.id=$2`, [workspaceId, id]);
  if (!i) throw notFound("Invoice");
  const versions = await q<{ version: number; content: unknown; subtotal: string; tax: string; total: string; sent_at: Date | null; created_by: string; created_at: Date }>(`SELECT version, content, subtotal, tax, total, sent_at, created_by, created_at FROM invoice_versions WHERE invoice_id=$1 ORDER BY version DESC`, [id]);
  return { invoice: i, versions: versions.map((v) => ({ ...v, content: Content.parse(v.content) })) };
}
