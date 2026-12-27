import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { plain, show } from "@/lib/minor";
import { recordOrder } from "@/domain/commerce";
import { enqueue } from "@/domain/queue";
import { COLS, isOpen, lockInvoice, nextAmount, owed, token, type Invoice } from "./invoices";
import * as paystack from "./paystack";

/**
 * Payments. An invoice counts money only from two sources: Paystack's own answer about a transaction, or a manager who
 * recorded cash or a transfer under their name. Provider messages, screenshots and agents never do.
 * Every check can run any number of times: it reads the truth from Paystack and applies it once.
 */
type Account = { id: string; workspace_id: string; mode: "test" | "live"; secret_ciphertext: string; signing_ciphertext: string | null; status: string; last_event_at: Date | null };
export type Payment = { id: string; workspace_id: string; invoice_id: string | null; account_id: string | null; source: string; mode: "test" | "live" | "manual"; reference: string; expected: string; amount: string; refunded: string; currency: string; status: "pending" | "confirmed" | "failed" | "abandoned" | "review" | "set_aside" | "void"; reason: string | null; provider_id: string | null; pay_url: string | null; recorded_name: string | null; receipt_token: string; paid_at: Date | null; checked_at: Date | null; created_at: Date; auto: boolean; consent_id: string | null };
const aad = (id: string) => `payment_account:${id}`;
const secretOf = (a: Account) => decryptSecret(a.secret_ciphertext, aad(a.id));

// ---- the brand's own Paystack account --------------------------------------------------------------
export const AccountInput = z.object({ secretKey: z.string().trim().regex(/^sk_(test|live)_[A-Za-z0-9]{16,80}$/, "Paste the secret key. It starts with sk_test_ or sk_live_."), signingSecret: z.string().trim().regex(/^whsec_[A-Za-z0-9_+/=-]{10,200}$/, "The webhook signing secret starts with whsec_").nullable().default(null) }).strict();
export async function connectAccount(workspaceId: string, userId: string, raw: unknown) {
  const b = AccountInput.parse(raw), mode = b.secretKey.startsWith("sk_live_") ? "live" : "test";
  await paystack.checkKey(b.secretKey);
  const old = await q1<{ id: string }>(`SELECT id FROM payment_accounts WHERE workspace_id=$1 AND mode=$2`, [workspaceId, mode]), id = old?.id ?? randomUUID();
  // A new key of the same Paystack account knows its earlier payments. Another account's key does not, and could never confirm or refund them.
  const known = old && (await q1<{ reference: string }>(`SELECT reference FROM payments WHERE account_id=$1 AND (provider_id IS NOT NULL OR status='pending' AND checked_at IS NOT NULL AND pay_url IS NOT NULL) ORDER BY provider_id IS NULL, created_at DESC LIMIT 1`, [old.id]));
  if (known) await paystack.verify(b.secretKey, known.reference).catch((e: AppError) => { throw e.code === "PAYSTACK_NOT_FOUND" ? new AppError("OTHER_ACCOUNT", "This key belongs to a different Paystack account. Disconnect the old one first.", 409) : e; });
  const s = encryptSecret(b.secretKey, aad(id)).ciphertext, w = b.signingSecret ? encryptSecret(b.signingSecret, aad(id)).ciphertext : null;
  await q(`INSERT INTO payment_accounts(id, workspace_id, mode, secret_ciphertext, signing_ciphertext, created_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (workspace_id, mode) DO UPDATE SET secret_ciphertext=$4, signing_ciphertext=COALESCE($5, payment_accounts.signing_ciphertext), status='connected'`, [id, workspaceId, mode, s, w, userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "payments.connect", entityType: "payment_account", entityId: id, metadata: { mode } });
  return { id, mode };
}
/** Payments already recorded stay. A payment page opened in the last day could still be paid, so it blocks this. */
export async function disconnectAccount(workspaceId: string, userId: string, mode: "test" | "live") {
  const a = await q1<{ id: string }>(`SELECT id FROM payment_accounts WHERE workspace_id=$1 AND mode=$2`, [workspaceId, mode]);
  if (!a) throw notFound("Paystack account");
  if (await q1(`SELECT 1 FROM payments WHERE account_id=$1 AND status='pending' AND created_at > now() - interval '1 day' LIMIT 1`, [a.id])) throw new AppError("OPEN_PAYMENTS", "A customer opened a payment page in the last day and may still pay. Try again tomorrow.", 409);
  await tx(async (c) => { await q(`UPDATE payments SET status='abandoned', reason='The Paystack account was disconnected' WHERE account_id=$1 AND status='pending'`, [a.id], c); await q(`DELETE FROM payment_accounts WHERE id=$1`, [a.id], c); });
  await audit({ workspaceId, actor: `user:${userId}`, action: "payments.disconnect", entityType: "payment_account", entityId: a.id, metadata: { mode } });
}
export const listAccounts = (workspaceId: string) => q<{ id: string; mode: "test" | "live"; status: string; has_signing: boolean; last_event_at: Date | null }>(`SELECT id, mode, status, signing_ciphertext IS NOT NULL has_signing, last_event_at FROM payment_accounts WHERE workspace_id=$1 ORDER BY mode`, [workspaceId]);

// ---- starting a payment ----------------------------------------------------------------------------
const autoOpen = (c: PoolClient, invoiceId: string) => q1(`SELECT 1 FROM payments WHERE invoice_id=$1 AND auto AND status='pending'`, [invoiceId], c);
/**
 * From the customer's invoice page. The amount is always worked out here, never taken from the browser.
 * `all` pays the whole rest of an invoice with agreed parts.
 * With `consentId` the payer has just agreed to automatic payments, so they always get a payment of their own: one that somebody
 * else already opened could save the wrong person's card.
 */
export async function startPayment(publicToken: string, email: string | null, consentId: string | null = null, all = false) {
  const first = await q1<{ id: string; workspace_id: string }>(`SELECT id, workspace_id FROM invoices WHERE public_token=$1 AND kind='invoice'`, [publicToken]);
  if (!first) throw notFound("Invoice");
  await checkInvoice(first.id); // an earlier payment may have gone through unnoticed
  const made = await tx(async (c) => {
    const i = await lockInvoice(c, first.workspace_id, first.id);
    if (!isOpen(i.status) || owed(i) <= 0) throw new AppError("NOTHING_DUE", i.status === "paid" ? "This invoice is already paid" : "This invoice cannot be paid", 409);
    if (await autoOpen(c, i.id)) throw new AppError("AUTO_PENDING", "An automatic payment for this invoice is being checked. Look again in a few minutes, so you do not pay twice.", 409);
    const a = await q1<Account>(`SELECT * FROM payment_accounts WHERE workspace_id=$1 AND mode=$2 AND status='connected'`, [i.workspace_id, i.test ? "test" : "live"], c);
    if (!a) throw new AppError("NO_ACCOUNT", "Online payment is not available for this invoice", 409);
    const amount = all ? owed(i) : nextAmount(i, (await q1<{ d: string }>(`SELECT to_char(now() AT TIME ZONE timezone,'YYYY-MM-DD') d FROM workspaces WHERE id=$1`, [i.workspace_id], c))!.d);
    const open = await q1<Payment>(`SELECT * FROM payments WHERE invoice_id=$1 AND status='pending' AND expected=$2 AND pay_url IS NOT NULL AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC LIMIT 1`, [i.id, amount], c);
    if (open && !consentId) return { url: open.pay_url! };
    const to = (await q1<{ email: string | null }>(`SELECT email FROM contacts WHERE id=$1`, [i.contact_id], c))?.email ?? z.string().trim().toLowerCase().email("Enter your email for the Paystack receipt").parse(email ?? "");
    const reference = `tg-${randomUUID().replace(/-/g, "")}`;
    const p = (await q1<{ id: string }>(`INSERT INTO payments(workspace_id, invoice_id, account_id, source, mode, reference, expected, currency, status, receipt_token, consent_id) VALUES ($1,$2,$3,'paystack',$4,$5,$6,$7,'pending',$8,$9) RETURNING id`, [i.workspace_id, i.id, a.id, a.mode, reference, amount, i.currency, token(), consentId], c))!;
    return { a, i, amount, to, reference, id: p.id };
  });
  if ("url" in made) return { url: made.url };
  // The row exists before Paystack is asked, so a payment can always be traced, even if the answer is lost.
  try {
    const url = await paystack.initialize(secretOf(made.a), { email: made.to, amount: made.amount, currency: made.i.currency, reference: made.reference, callbackUrl: `${env().APP_BASE_URL.replace(/\/+$/, "")}/i/${publicToken}`, invoiceId: made.i.id });
    await q(`UPDATE payments SET pay_url=$2 WHERE id=$1`, [made.id, url]);
    return { url };
  } catch (e) {
    if (e instanceof AppError && ["PAYSTACK_REJECTED", "PAYSTACK_KEY"].includes(e.code)) { await q(`UPDATE payments SET status='failed', reason=$2 WHERE id=$1`, [made.id, e.message]); if (e.code === "PAYSTACK_KEY") await keyRefused(made.a); }
    throw new AppError("PAYMENT_UNAVAILABLE", "The payment page could not be opened. Nothing was charged. Try again in a minute.", 502);
  }
}
/** The reusable card behind a confirmed payment, from Paystack's own answer. Null when the payer used something that cannot be charged again. */
export async function cardOf(paymentId: string) {
  const p = await q1<Payment>(`SELECT * FROM payments WHERE id=$1 AND status='confirmed' AND source='paystack'`, [paymentId]), a = p && (await q1<Account>(`SELECT * FROM payment_accounts WHERE id=$1`, [p.account_id]));
  if (!p || !a) return null;
  const t = await paystack.verify(secretOf(a), p.reference);
  return t.status === "success" && t.reference === p.reference && t.domain === a.mode && t.card ? { ...t.card, accountId: a.id } : null;
}
/**
 * One automatic charge of a card whose owner agreed to it. `allowed` runs under the invoice's lock and decides again.
 * The payment exists before Paystack is asked, only one can be open for an invoice, and an unclear answer is never sent again:
 * `checkPayment` finds out what happened.
 */
export async function chargeSaved(workspaceId: string, invoiceId: string, consentId: string, allowed: (c: PoolClient, i: Invoice) => Promise<{ accountId: string; code: string; email: string; max: number; currency: string } | null>) {
  if (!env().ALLOW_LIVE_CHARGES || !(await checkInvoice(invoiceId))) return "wait" as const; // switched off, or an earlier payment is unclear
  const made = await tx(async (c) => {
    const i = await lockInvoice(c, workspaceId, invoiceId), amount = owed(i);
    if (i.test || !isOpen(i.status) || amount <= 0 || i.plan.length) return null;
    // Someone may be on the payment page now.
    if (await q1(`SELECT 1 FROM payments WHERE invoice_id=$1 AND status='pending' AND (auto OR created_at > now() - interval '1 day')`, [i.id], c)) return null;
    const card = await allowed(c, i);
    if (!card || amount > card.max || i.currency !== card.currency) return null;
    const a = await q1<Account>(`SELECT * FROM payment_accounts WHERE id=$1 AND workspace_id=$2 AND mode='live' AND status='connected'`, [card.accountId, workspaceId], c);
    if (!a) return null;
    const reference = `tg-${randomUUID().replace(/-/g, "")}`;
    const p = (await q1<{ id: string }>(`INSERT INTO payments(workspace_id, invoice_id, account_id, source, mode, reference, expected, currency, status, receipt_token, auto, consent_id) VALUES ($1,$2,$3,'paystack',$4,$5,$6,$7,'pending',$8,true,$9) RETURNING id`, [workspaceId, i.id, a.id, a.mode, reference, amount, i.currency, token(), consentId], c))!;
    await audit({ workspaceId, actor: "system", action: "payment.auto_charge", entityType: "payment", entityId: p.id, metadata: { amount, consent: consentId } }, c);
    return { a, i, card, amount, reference, id: p.id };
  });
  if (!made) return "wait" as const;
  let refused = false;
  try { await paystack.charge(secretOf(made.a), { code: made.card.code, email: made.card.email, amount: made.amount, currency: made.i.currency, reference: made.reference, invoiceId: made.i.id }); }
  catch (e) { refused = e instanceof AppError && ["PAYSTACK_REJECTED", "PAYSTACK_KEY", "PAYSTACK_NOT_FOUND"].includes(e.code); if (e instanceof AppError && e.code === "PAYSTACK_KEY") await keyRefused(made.a); }
  const s = await checkPayment(made.id).catch(() => "pending" as const);
  // Paystack said no in plain words and has no such payment: nothing was charged.
  if (refused && s === "pending" && (await unknownToPaystack(made.a, made.reference))) { await failAuto(made.id, "Paystack refused to charge this card"); return "failed" as const; }
  return s;
}
const unknownToPaystack = (a: Account, reference: string) => paystack.verify(secretOf(a), reference).then(() => false, (e) => e instanceof AppError && e.code === "PAYSTACK_NOT_FOUND");
const failAuto = (id: string, reason: string) => q(`UPDATE payments SET status='failed', reason=$2 WHERE id=$1 AND status='pending' AND auto`, [id, reason]);
async function keyRefused(a: Account) {
  if (await q1(`UPDATE payment_accounts SET status='rejected' WHERE id=$1 AND status='connected' RETURNING id`, [a.id])) await notify({ workspaceId: a.workspace_id, severity: "danger", kind: "payments", message: `Paystack refused your ${a.mode} key. Customers cannot pay online until you connect it again.` });
}

// ---- learning the truth ----------------------------------------------------------------------------
/** Adds up the invoice from its confirmed payments. The only place that changes an invoice's paid state. */
async function settle(c: PoolClient, i: Invoice) {
  const s = (await q1<{ received: string; refunded: string; last: Date | null }>(`SELECT COALESCE(sum(amount),0) received, COALESCE(sum(refunded),0) refunded, max(paid_at) last FROM payments WHERE invoice_id=$1 AND status='confirmed'`, [i.id], c))!;
  const got = Number(s.received), back = Number(s.refunded), total = Number(i.total);
  if (i.status === "cancelled") { await q(`UPDATE invoices SET received=$2, refunded=$3, updated_at=now() WHERE id=$1`, [i.id, got, back], c); await (await import("./commission")).moneyChanged(c, i, got); return "cancelled"; }
  // A part refund of a paid invoice does not make the customer owe money again.
  const status = got > 0 && back >= got ? "refunded" : got >= total ? "paid" : got > 0 ? "part_paid" : "sent";
  await q(`UPDATE invoices SET received=$2, refunded=$3, status=$4, paid_at=CASE WHEN $4 IN ('paid','refunded') THEN COALESCE(paid_at, $5) END, due_on=COALESCE((SELECT min((s->>'on')::date) FROM jsonb_array_elements(plan) s WHERE (s->>'upto')::bigint > $2), due_on), updated_at=now() WHERE id=$1`, [i.id, got, back, status, s.last], c);
  await (await import("@/orders/orders")).docChanged(c, i, status);
  // The amount in a waiting reminder is no longer right once money came in.
  if (got > Number(i.received) || status === "paid" || status === "refunded") await q(`UPDATE outbound_messages SET status='skipped', reason='Paid before it was sent' WHERE invoice_id=$1 AND invoice_kind='reminder' AND status='queued'`, [i.id], c);
  if (status === "paid" || status === "refunded") {
    await q(`UPDATE payment_promises SET status='dismissed' WHERE invoice_id=$1 AND status='suggested'`, [i.id], c);
  }
  await (await import("./commission")).moneyChanged(c, i, got);
  return status;
}

export async function checkPayment(paymentId: string): Promise<Payment["status"]> {
  const p0 = await q1<Payment>(`SELECT * FROM payments WHERE id=$1`, [paymentId]);
  if (!p0) throw notFound("Payment");
  if (p0.source !== "paystack" || !p0.account_id || ["set_aside", "void"].includes(p0.status)) return p0.status;
  const a = await q1<Account>(`SELECT * FROM payment_accounts WHERE id=$1`, [p0.account_id]);
  if (!a) return p0.status;
  let t: paystack.Tx, back = 0;
  try {
    t = await paystack.verify(secretOf(a), p0.reference);
    if (t.status === "reversed") back = t.amount;
    else if (t.status === "success" && p0.status !== "pending") back = await paystack.refundedTotal(secretOf(a), t.id);
  } catch (e) {
    const code = e instanceof AppError ? e.code : "";
    if (code === "PAYSTACK_KEY") await keyRefused(a);
    // Unknown to Paystack: nobody opened the page. Anything else is unclear, so the payment stays open and is checked again.
    await q(`UPDATE payments SET checked_at=now(), status=CASE WHEN $2 AND status='pending' AND created_at < now() - interval '7 days' THEN 'abandoned' ELSE status END WHERE id=$1`, [p0.id, code === "PAYSTACK_NOT_FOUND"]);
    // An automatic charge that Paystack still does not know after an hour never reached it.
    if (code === "PAYSTACK_NOT_FOUND" && p0.auto && p0.status === "pending" && +p0.created_at < Date.now() - 3600_000) { await failAuto(p0.id, "The charge never reached Paystack"); return "failed"; }
    if (code === "PAYSTACK_NOT_FOUND") return p0.status;
    throw e;
  }
  const done = await tx(async (c) => {
    const inv = p0.invoice_id ? await lockInvoice(c, p0.workspace_id, p0.invoice_id) : null;
    const p = (await q1<Payment>(`SELECT * FROM payments WHERE id=$1 FOR UPDATE`, [p0.id], c))!;
    await q(`UPDATE payments SET checked_at=now() WHERE id=$1`, [p.id], c);
    if (["set_aside", "void"].includes(p.status)) return { p, status: p.status, news: false };
    if (t.status !== "success" && t.status !== "reversed") {
      if (p.status === "pending" && (t.status === "failed" || +p.created_at < Date.now() - (p.auto ? 1 : 7) * 86400_000)) { const s = t.status === "failed" ? "failed" as const : "abandoned" as const; await q(`UPDATE payments SET status=$2, reason=$3 WHERE id=$1`, [p.id, s, s === "failed" ? "The payment did not go through" : null], c); return { p, status: s, news: false }; }
      return { p, status: p.status, news: false };
    }
    if (p.status === "confirmed" || p.status === "review") {
      if (back !== Number(p.refunded) && back <= Number(p.amount)) {
        await q(`UPDATE payments SET refunded=$2 WHERE id=$1`, [p.id, back], c);
        await audit({ workspaceId: p.workspace_id, actor: "system", action: "payment.refunded", entityType: "payment", entityId: p.id, metadata: { refunded: back } }, c);
        if (inv && p.status === "confirmed") await settle(c, inv);
        await notify({ workspaceId: p.workspace_id, severity: "info", kind: "payments", message: `${p.mode === "test" ? "[TEST] " : ""}Paystack returned ${show(back, p.currency)} to the customer${inv ? ` for ${inv.number}` : ""}.`, entityType: "invoice", entityId: inv?.id }, c);
      }
      return { p, status: p.status, news: false };
    }
    const why = t.reference !== p.reference ? "Paystack answered about another payment" : t.domain !== a.mode || p.mode !== a.mode ? "A test payment cannot pay a real invoice" : t.currency !== p.currency ? `Paid in ${t.currency}, expected ${p.currency}` : t.amount !== Number(p.expected) ? `Paid ${show(t.amount, p.currency)}, expected ${show(p.expected, p.currency)}`
      : !inv ? "No invoice belongs to this payment" : inv.status === "cancelled" || inv.status === "draft" ? `The invoice is ${inv.status}` : t.amount > owed(inv) ? "This is more than the customer still owed, perhaps paid twice" : null;
    const status = why ? "review" as const : "confirmed" as const;
    await q(`UPDATE payments SET status=$2, reason=$3, amount=$4, refunded=$5, provider_id=$6, paid_at=COALESCE($7, now()) WHERE id=$1`, [p.id, status, why, t.amount, back, t.id, t.paidAt], c);
    if (inv && !why) await settle(c, inv);
    await audit({ workspaceId: p.workspace_id, actor: "system", action: `payment.${status}`, entityType: "payment", entityId: p.id, metadata: { amount: t.amount, currency: t.currency, reason: why } }, c);
    await notify({ workspaceId: p.workspace_id, severity: why ? "warning" : "success", kind: "payments", message: why ? `A payment needs review: ${why}.` : `${p.mode === "test" ? "[TEST] " : ""}Paystack confirmed ${show(t.amount, p.currency)} for ${inv!.number}.`, entityType: "invoice", entityId: inv?.id }, c);
    return { p, status, news: !why };
  });
  if (p0.invoice_id) await syncOrder(p0.invoice_id);
  if (done.news) { const { sendReceipt } = await import("./reminders"); await sendReceipt(p0.id).catch((e: Error) => log("warn", "receipt not queued", { err: e.message })); }
  return done.status;
}
/** Checks every payment of an invoice that is still open. Unclear answers are left for the next check. */
export async function checkInvoice(invoiceId: string) {
  let clear = true;
  for (const p of await q<{ id: string }>(`SELECT id FROM payments WHERE invoice_id=$1 AND status='pending' AND (checked_at IS NULL OR checked_at < now() - interval '5 seconds') ORDER BY created_at DESC LIMIT 5`, [invoiceId])) await checkPayment(p.id).catch(() => { clear = false; });
  return clear;
}

/** A paid invoice becomes one order, so revenue, attribution and customer value include it once. Test invoices and invoices made from an order never do. */
export async function syncOrder(invoiceId: string) {
  const i = await q1<Invoice & { email: string | null }>(`SELECT ${COLS}, c.email FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.id=$1`, [invoiceId]);
  if (!i || i.test || i.kind !== "invoice" || i.source_type === "order") return;
  const want = i.status === "paid" ? "paid" : i.status === "refunded" ? "refunded" : null;
  if (!want || i.order_state === want || (want === "refunded" && !i.order_state)) return;
  const v = (await q1<{ content: { items: { name: string; quantity: number; unitPrice: number }[] } }>(`SELECT content FROM invoice_versions WHERE invoice_id=$1 AND version=$2`, [i.id, i.sent_version]))!;
  const auto = await q1(`SELECT 1 FROM payments WHERE invoice_id=$1 AND status='confirmed' AND source='paystack'`, [i.id]);
  await recordOrder(i.workspace_id, "system", { externalRef: `invoice:${i.number}`, status: want, total: Number(plain(i.total)), currency: i.currency, items: v.content.items.map((x) => ({ name: x.name, quantity: Math.min(x.quantity, 10000), unitPrice: x.unitPrice / 100 })), occurredAt: (i.paid_at ?? new Date()).toISOString() }, auto ? "webhook" : "owner_entered", i.contact_id);
  await q(`UPDATE invoices SET order_state=$2 WHERE id=$1`, [i.id, want]);
}

// ---- Paystack's messages ---------------------------------------------------------------------------
type Event = { event?: unknown; data?: Record<string, unknown> };
const ours = (v: unknown): v is string => typeof v === "string" && /^tg-[0-9a-f]{32}$/.test(v);
/** Verified, saved once, answered at once. The worker does the rest, and trusts only what Paystack's API then says. */
export async function receiveEvent(accountId: string, raw: string, h: { current: string | null; legacy: string | null }) {
  const a = /^[0-9a-f-]{36}$/.test(accountId) ? await q1<Account>(`SELECT * FROM payment_accounts WHERE id=$1`, [accountId]) : null;
  if (!a) throw new AppError("NOT_FOUND", "Unknown account", 404);
  if (!paystack.signatureOk(raw, h, { secret: secretOf(a), signing: a.signing_ciphertext ? decryptSecret(a.signing_ciphertext, aad(a.id)) : null })) throw new AppError("UNAUTHORIZED", "Bad signature", 401);
  let e: Event; try { e = JSON.parse(raw) as Event; } catch { throw new AppError("BAD_BODY", "Not JSON", 400); }
  const d = e.data ?? {}, tr = d.transaction as Record<string, unknown> | undefined;
  // Refund messages name the original payment in one of several places, depending on the version.
  const ref = [d.transaction_reference, tr?.reference, d.reference].find(ours) ?? null;
  await tx(async (c) => {
    await q(`UPDATE payment_accounts SET last_event_at=now() WHERE id=$1`, [a.id], c);
    if (!ref) return; // the business also uses Paystack elsewhere: not our payment
    const r = await q1(`INSERT INTO payment_events(account_id, body_hash, type, reference) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, [a.id, createHash("sha256").update(raw).digest("hex"), String(e.event ?? "unknown").slice(0, 80), ref], c);
    if (r) await enqueue(c, "payment_events", {}, { jobKey: "payment_events", maxAttempts: 3 });
  });
  return { ok: true };
}
export async function processEvents() {
  let n = 0;
  for (const e of await q<{ id: string; account_id: string; reference: string; type: string }>(`SELECT id, account_id, reference, type FROM payment_events WHERE processed_at IS NULL AND received_at < now() + interval '1 second' ORDER BY id LIMIT 100`)) {
    try {
      const p = (await q1<{ id: string }>(`SELECT id FROM payments WHERE account_id=$1 AND reference=$2`, [e.account_id, e.reference])) ?? (await adopt(e.account_id, e.reference));
      const result = p ? await checkPayment(p.id) : "unknown";
      if (p && e.type.startsWith("charge.dispute.create")) await disputed(p.id);
      await q(`UPDATE payment_events SET processed_at=now(), attempts=attempts+1, result=$2 WHERE id=$1`, [e.id, result]);
      n++;
    } catch (err) {
      // Paystack did not answer: try again on the next run, for about five hours; the scheduled recheck also covers it.
      await q(`UPDATE payment_events SET attempts=attempts+1, result=$2, processed_at=CASE WHEN attempts >= 300 THEN now() END WHERE id=$1`, [e.id, String((err as Error).message).slice(0, 200)]);
    }
  }
  return n;
}
/** The customer's bank questions a payment. Reminders stop, and a person must answer it in Paystack. */
async function disputed(paymentId: string) {
  const r = await q1<{ id: string; workspace_id: string; number: string }>(`UPDATE invoices i SET disputed_at=COALESCE(disputed_at, now()) FROM payments p WHERE p.id=$1 AND i.id=p.invoice_id RETURNING i.id, i.workspace_id, i.number`, [paymentId]);
  if (r) await notify({ workspaceId: r.workspace_id, severity: "danger", kind: "payments", message: `A customer disputed a payment for ${r.number} with their bank. Answer it in Paystack before its deadline.`, entityType: "invoice", entityId: r.id });
}
/** A payment with one of our references that this database does not know, for example after restoring a backup. It goes to review. */
async function adopt(accountId: string, reference: string) {
  const a = (await q1<Account>(`SELECT * FROM payment_accounts WHERE id=$1`, [accountId]))!, t = await paystack.verify(secretOf(a), reference).catch((e: AppError) => { if (e.code === "PAYSTACK_NOT_FOUND") return null; throw e; });
  if (!t || t.status !== "success" || t.reference !== reference || t.amount <= 0) return null;
  return q1<{ id: string }>(`INSERT INTO payments(workspace_id, account_id, source, mode, reference, expected, currency, status, receipt_token) VALUES ($1,$2,'paystack',$3,$4,$5,$6,'pending',$7) ON CONFLICT (reference) DO NOTHING RETURNING id`, [a.workspace_id, a.id, a.mode, reference, t.amount, t.currency, token()]);
}
/** Every minute: open payments in case a message never arrives, failed ones the customer may have tried again, and refunds of the last 90 days once a day. */
export async function recheckPayments() {
  await processEvents();
  const rows = await q<{ id: string }>(`(SELECT id FROM payments WHERE status='pending' AND (checked_at IS NULL AND created_at < now() - interval '1 minute' OR checked_at < now() - CASE WHEN created_at > now() - interval '1 hour' THEN interval '2 minutes' WHEN created_at > now() - interval '1 day' THEN interval '30 minutes' ELSE interval '12 hours' END) ORDER BY checked_at NULLS FIRST LIMIT 50)
    UNION ALL (SELECT id FROM payments WHERE source='paystack' AND status='failed' AND provider_id IS NULL AND pay_url IS NOT NULL AND created_at > now() - interval '1 day' AND checked_at < now() - interval '15 minutes' ORDER BY checked_at LIMIT 20)
    UNION ALL (SELECT id FROM payments WHERE source='paystack' AND status='confirmed' AND account_id IS NOT NULL AND refunded < amount AND paid_at > now() - interval '90 days' AND checked_at < now() - interval '24 hours' ORDER BY checked_at LIMIT 20)`);
  let unclear = 0;
  for (const r of rows) await checkPayment(r.id).catch(() => { unclear++; });
  for (const i of await q<{ id: string }>(`SELECT id FROM invoices WHERE NOT test AND kind='invoice' AND source_type IS DISTINCT FROM 'order' AND ((status='paid' AND order_state IS NULL) OR (status='refunded' AND order_state='paid')) LIMIT 50`)) await syncOrder(i.id);
  return { checked: rows.length, unclear };
}

// ---- people --------------------------------------------------------------------------------------
export const ManualInput = z.object({ invoiceId: z.string().uuid(), source: z.enum(["cash", "transfer", "card_terminal"]), amount: z.number().int().min(1).max(1e13), paidAt: z.string().datetime({ offset: true }), key: z.string().uuid() }).strict();
/** Money that arrived outside Paystack, under the name of the person who says so. `key` makes a double tap count once. */
export async function recordManual(workspaceId: string, user: { id: string; name: string }, raw: unknown) {
  const b = ManualInput.parse(raw), at = new Date(b.paidAt);
  if (+at > Date.now() + 60_000) throw new AppError("FUTURE", "The date is in the future", 422);
  const r = await tx(async (c) => {
    const i = await lockInvoice(c, workspaceId, b.invoiceId), reference = `rec-${b.key}`;
    const had = await q1<{ id: string; invoice_id: string }>(`SELECT id, invoice_id FROM payments WHERE workspace_id=$1 AND reference=$2`, [workspaceId, reference], c);
    if (had) return { id: had.id, created: false };
    if (i.kind !== "invoice" || !isOpen(i.status)) throw new AppError("NOTHING_DUE", `This ${i.kind} is ${i.status.replace("_", " ")}`, 409);
    if (b.amount > owed(i)) throw new AppError("TOO_MUCH", `Only ${show(owed(i), i.currency)} is still owed`, 422);
    const p = (await q1<{ id: string }>(`INSERT INTO payments(workspace_id, invoice_id, source, mode, reference, expected, amount, currency, status, recorded_by, recorded_name, receipt_token, paid_at) VALUES ($1,$2,$3,'manual',$4,$5,$5,$6,'confirmed',$7,$8,$9,$10) RETURNING id`, [workspaceId, i.id, b.source, reference, b.amount, i.currency, user.id, user.name.slice(0, 120), token(), at], c))!;
    await settle(c, i);
    await audit({ workspaceId, actor: `user:${user.id}`, action: "payment.recorded", entityType: "payment", entityId: p.id, metadata: { source: b.source, amount: b.amount } }, c);
    return { id: p.id, created: true };
  });
  await syncOrder(b.invoiceId);
  return r;
}
/** Money given back outside Paystack. For a Paystack payment the refund is made in Paystack and found by the check. */
export async function recordManualRefund(workspaceId: string, userId: string, paymentId: string, amount: number) {
  const n = z.number().int().min(1).parse(amount);
  const id = await tx(async (c) => {
    const p0 = await q1<Payment>(`SELECT * FROM payments WHERE workspace_id=$1 AND id=$2`, [workspaceId, paymentId], c);
    if (!p0?.invoice_id) throw notFound("Payment");
    const i = await lockInvoice(c, workspaceId, p0.invoice_id), p = (await q1<Payment>(`SELECT * FROM payments WHERE id=$1 FOR UPDATE`, [paymentId], c))!;
    if (p.source === "paystack") throw new AppError("REFUND_AT_PAYSTACK", "Refund this payment in Paystack. Torch then shows it here.", 409);
    if (p.status !== "confirmed" || Number(p.refunded) + n > Number(p.amount)) throw new AppError("TOO_MUCH", "That is more than was received", 422);
    await q(`UPDATE payments SET refunded=refunded+$2 WHERE id=$1`, [p.id, n], c);
    await settle(c, i);
    await audit({ workspaceId, actor: `user:${userId}`, action: "payment.refund_recorded", entityType: "payment", entityId: p.id, metadata: { amount: n } }, c);
    return i.id;
  });
  await syncOrder(id);
}
/** A mistaken entry is kept, marked void with the reason, and no longer counts. */
export async function voidManual(workspaceId: string, userId: string, paymentId: string, reason: string) {
  const why = z.string().trim().min(3, "Say why").max(200).parse(reason);
  await tx(async (c) => {
    const p0 = await q1<Payment>(`SELECT * FROM payments WHERE workspace_id=$1 AND id=$2 AND source<>'paystack'`, [workspaceId, paymentId], c);
    if (!p0?.invoice_id) throw notFound("Payment");
    const i = await lockInvoice(c, workspaceId, p0.invoice_id);
    if (i.order_state) throw new AppError("ALREADY_COUNTED", "This invoice is already in your sales. Record a refund instead.", 409);
    await q(`UPDATE payments SET status='void', reason=$2 WHERE id=$1 AND status='confirmed'`, [paymentId, why], c);
    await settle(c, i);
    await audit({ workspaceId, actor: `user:${userId}`, action: "payment.void", entityType: "payment", entityId: paymentId, metadata: { reason: why } }, c);
  });
}
export const ReviewInput = z.object({ id: z.string().uuid(), decision: z.enum(["count", "set_aside"]), invoiceId: z.string().uuid().nullable().default(null), note: z.string().trim().min(3, "Add a short note").max(300) }).strict();
/** A person decides about a payment that Paystack confirmed but that did not match. */
export async function decideReview(workspaceId: string, userId: string, raw: unknown) {
  const b = ReviewInput.parse(raw);
  const invoiceId = await tx(async (c) => {
    const p0 = await q1<Payment>(`SELECT * FROM payments WHERE workspace_id=$1 AND id=$2 AND status='review'`, [workspaceId, b.id], c);
    if (!p0) throw notFound("Payment to review");
    if (b.decision === "set_aside") { await q(`UPDATE payments SET status='set_aside', reason=$2 WHERE id=$1 AND status='review'`, [b.id, `${p0.reason ?? ""} Set aside: ${b.note}`.trim()], c); }
    const target = b.decision === "count" ? b.invoiceId ?? p0.invoice_id : null;
    if (b.decision === "count") {
      if (!target) throw new AppError("CHOOSE_INVOICE", "Choose the invoice this payment belongs to", 422);
      const i = await lockInvoice(c, workspaceId, target), p = (await q1<Payment>(`SELECT * FROM payments WHERE id=$1 AND status='review' FOR UPDATE`, [b.id], c));
      if (!p) throw notFound("Payment to review");
      if (p.currency !== i.currency || (p.mode === "test") !== i.test) throw new AppError("NOT_COMPARABLE", "The currency or test mode does not match this invoice", 409);
      if (["draft", "cancelled", "refunded"].includes(i.status) || i.kind !== "invoice") throw new AppError("CLOSED", `This ${i.kind} is ${i.status}`, 409);
      await q(`UPDATE payments SET status='confirmed', invoice_id=$2, reason=$3 WHERE id=$1`, [p.id, i.id, `Counted after review: ${b.note}`], c);
      await settle(c, i);
    }
    await audit({ workspaceId, actor: `user:${userId}`, action: `payment.review_${b.decision}`, entityType: "payment", entityId: b.id, metadata: { note: b.note } }, c);
    return target;
  });
  if (invoiceId) await syncOrder(invoiceId);
}
/** For staff and customers: is this money really there? No names, contact details or items. */
export async function publicReceipt(tokenValue: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(tokenValue)) return null;
  return q1<{ brand: string; number: string; amount: string; refunded: string; currency: string; status: string; source: string; mode: string; paid_at: Date | null; timezone: string }>(`SELECT w.name brand, i.number, p.amount, p.refunded, p.currency, p.status, p.source, p.mode, p.paid_at, w.timezone FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN workspaces w ON w.id=p.workspace_id WHERE p.receipt_token=$1 AND p.status IN ('confirmed','void')`, [tokenValue]);
}
export const paymentsOf = (workspaceId: string, invoiceId: string) => q<Payment>(`SELECT * FROM payments WHERE workspace_id=$1 AND invoice_id=$2 ORDER BY created_at DESC`, [workspaceId, invoiceId]);
