import { DateTime } from "luxon";
import { z } from "zod";
import { q } from "@/lib/db";
import { CURRENCIES, show, toMinor } from "@/lib/minor";
import { createDoc, getDoc, nextAmount, owed, type ContentT } from "@/payments/invoices";
import { MAX_PARTS, schedule, splitParts, stepsOf } from "@/lib/instalments";
import { remind, sendDoc } from "@/payments/reminders";
import { findHelp, plainStep } from "@/lib/help";
import { listRepeats, openBills } from "@/payments/bills";
import { listDocs, moneySummary, openPromises, toReview, type ListRow } from "@/payments/records";
import { groups, balances, listSellers, withoutSeller } from "@/payments/commission";
import { drafts, listSlips, listStaff } from "@/payments/payroll";
import { moneyFinder } from "@/domain/money-finder";
import { FOLLOW_UP, recovered } from "@/domain/recovery";
import { label, listVariants } from "@/orders/stock";
import { costSummary, inboxSettings, openMinutes } from "@/messaging/service";
import { actor, def, Empty, fail, guarded, ok, uuid } from "./tools-kit";

/**
 * Money and waiting customers, as extra tools for the existing agents. What is deliberately missing: no tool confirms or records a
 * payment, sets a price, gives a discount, refunds, cancels, clears a dispute, or changes payment accounts or settings.
 */
const customerText = (s: string) => `<<customer text>> ${s.slice(0, 300)} <<end>>`;
const named = (n: string | null) => n ?? "No name";
/** In words that change when any date or amount changes, so an approval covers exactly these parts. */
const partsText = (c: ContentT, currency: string) => (c.plan.length ? stepsOf(c).map((s, n, l) => `${s.on}: ${show(s.upto - (l[n - 1]?.upto ?? 0), currency)}`).join(", ") : "none");
const row = (i: ListRow) => ({ invoiceId: i.id, number: i.number, kind: i.kind, customer: named(i.customer), contactId: i.contact_id, status: i.status, total: show(i.total, i.currency), owed: i.kind === "invoice" ? show(owed(i), i.currency) : null, due: i.due_on, daysLate: i.days_late && i.days_late > 0 ? i.days_late : null, disputed: Boolean(i.disputed_at), ...(i.test ? { test: "TEST, not real money" } : {}) });

def({
  id: "money_overview", title: "Money overview", permission: "read", input: Empty,
  description: "Money customers owe by age, money in and out this month, payments a person must review, promises to pay, payments that came within 7 days after a follow-up, and WhatsApp message costs. Say 'paid after follow-up', never that the follow-up caused it. Real records only; test invoices and test payments are left out. Amounts in different currencies are never added together.",
  run: (ctx) => guarded(async () => {
    const [m, review, promises, cost, back] = await Promise.all([moneySummary(ctx.workspaceId), toReview(ctx.workspaceId), openPromises(ctx.workspaceId), costSummary(ctx.workspaceId, ctx.tz), recovered(ctx.workspaceId)]);
    return ok({ owed: m.debt.map((d) => ({ invoices: d.n, total: show(d.total, d.currency), notDue: show(d.not_due, d.currency), upTo30DaysLate: show(d.d30, d.currency), days31To60: show(d.d60, d.currency), over60Days: show(d.older, d.currency) })),
      thisMonth: m.moved.map((x) => ({ moneyIn: show(x.money_in, x.currency), moneyOut: show(x.money_out, x.currency) })), needsReview: review.length,
      paidAfterFollowUp: { totals: back.totals.map((t) => ({ total: show(t.total, t.currency), confirmedByPaystack: show(t.byPaystack, t.currency), recordedByHand: show(t.byHand, t.currency), payments: t.payments })), latest: back.rows.slice(0, 10).map((r) => ({ invoice: r.number, amount: show(r.net, r.currency), after: FOLLOW_UP[r.follow_up] })) },
      promisesToConfirm: promises.map((p) => ({ invoice: p.number, promisedOn: p.promised_on, said: customerText(p.quote) })), whatsapp: { currency: cost.currency, cost: cost.cost, messages: cost.messages, messagesWithoutPrice: cost.unpriced, monthlyLimit: cost.limit }, url: "/money" },
    m.debt.length ? `${m.debt.reduce((n, d) => n + d.n, 0)} unpaid invoice(s): ${m.debt.map((d) => show(d.total, d.currency)).join(" and ")}` : "No unpaid invoices");
  }),
});
def({
  id: "invoice_list", title: "Invoices and quotes", permission: "read", input: z.object({ view: z.enum(["open", "late", "quotes", "all"]).default("open") }).strict(),
  description: "Invoices and quotes with customer name, status, amount owed and days late. 'late' lists the longest overdue first.",
  run: (ctx, i) => guarded(async () => { const l = await listDocs(ctx.workspaceId, i.view); return ok(l.slice(0, 40).map(row), `${l.length} found${l.length > 40 ? ", first 40 shown" : ""}`); }),
});
def({
  id: "invoice_details", title: "Invoice details", permission: "read", input: z.object({ invoiceId: uuid }).strict(),
  description: "One invoice or quote: items, amounts, payments confirmed, reminders and promises. Use its number, customer and total exactly when asking to send it.",
  run: (ctx, a) => guarded(async () => {
    const d = await getDoc(ctx.workspaceId, a.invoiceId), i = d.invoice, v = d.versions[0]!;
    const reminders = await q<{ for_date: string; status: string; reason: string | null }>(`SELECT to_char(for_date,'YYYY-MM-DD') for_date, status, reason FROM invoice_reminders WHERE workspace_id=$1 AND invoice_id=$2 ORDER BY for_date DESC LIMIT 10`, [ctx.workspaceId, i.id]);
    const promises = await q<{ promised_on: string; status: string }>(`SELECT to_char(promised_on,'YYYY-MM-DD') promised_on, status FROM payment_promises WHERE workspace_id=$1 AND invoice_id=$2 AND status<>'dismissed' ORDER BY created_at DESC LIMIT 5`, [ctx.workspaceId, i.id]);
    return ok({ invoiceId: i.id, number: i.number, kind: i.kind, customer: named(i.customer), contactId: i.contact_id, status: i.status, total: show(v.total, i.currency), received: show(i.received, i.currency), owed: show(owed(i), i.currency), nextPayment: show(nextAmount(i, DateTime.now().setZone(ctx.tz).toISODate()!), i.currency), due: i.due_on, instalments: partsText(v.content, i.currency), ...(i.plan.length && i.sent_version ? { parts: schedule(i.plan, Number(i.deposit), Number(i.received), DateTime.now().setZone(ctx.tz).toISODate()!).map((p) => ({ part: p.label, due: p.on, amount: show(p.amount, i.currency), left: show(p.left, i.currency), state: p.state })) } : {}),
      disputed: Boolean(i.disputed_at), changesNotSent: i.sent_version !== null && i.sent_version !== i.current_version, items: v.content.items.map((x) => ({ name: x.name, quantity: x.quantity, unitPrice: show(x.unitPrice, i.currency) })), reminders, promises, ...(i.test ? { test: "TEST, not real money" } : {}), url: `/money/${i.id}` }, `${i.number}: ${i.status}`);
  }),
});
def({
  id: "customers_waiting", title: "Customers waiting for a reply", permission: "read", input: Empty,
  description: "Conversations where the customer wrote last, longest wait first: minutes waited in opening hours, and hours left in WhatsApp's 24-hour reply window.",
  run: (ctx) => guarded(async () => {
    const now = new Date(), s = await inboxSettings(ctx.workspaceId);
    const t = await q<{ id: string; contact_id: string; name: string | null; channel: string; waiting_since: Date; last_inbound_at: Date; assigned_to: string; simulated: boolean; last: string | null }>(`SELECT t.id, t.contact_id, c.name, t.channel, t.waiting_since, t.last_inbound_at, t.assigned_to, m.simulated, m.body AS last FROM inbox_threads t JOIN contacts c ON c.id=t.contact_id
        LEFT JOIN LATERAL (SELECT simulated, body FROM inbox_messages WHERE thread_id=t.id AND direction='in' ORDER BY at DESC LIMIT 1) m ON true WHERE t.workspace_id=$1 AND t.waiting_since IS NOT NULL AND t.status<>'closed' ORDER BY t.waiting_since LIMIT 30`, [ctx.workspaceId]);
    return ok(t.map((x) => ({ threadId: x.id, contactId: x.contact_id, customer: named(x.name), channel: x.channel, waitedOpeningHours: Math.round(openMinutes(x.waiting_since, now, ctx.tz, s) / 6) / 10, windowHoursLeft: x.channel === "whatsapp" ? Math.max(0, Math.round((24 - (now.getTime() - x.last_inbound_at.getTime()) / 3600_000) * 10) / 10) : null, assignedTo: x.assigned_to, lastMessage: customerText(x.last ?? ""), ...(x.simulated ? { simulated: "SIMULATED, not a real customer" } : {}) })), `${t.length} waiting`);
  }),
});
def({
  id: "money_finder", title: "Money Finder", permission: "read", input: Empty,
  description: "One list of money within reach, best first: late invoices, unanswered quotes, waiting customers, regulars who are late, unfinished orders and open Radar ideas. The order is a simple rule, not a prediction. Amounts are what is owed or usual, not what will be earned.",
  run: (ctx) => guarded(async () => { const l = await moneyFinder(ctx.workspaceId, 25); return ok(l.map((x) => ({ kind: x.kind, id: x.key.slice(x.key.indexOf(":") + 1), title: x.title, detail: x.detail, amount: x.amount, amountIs: x.amountLabel })), `${l.length} item(s)`); }),
});
def({
  id: "commission_overview", title: "Commission", permission: "read", input: Empty,
  // Everyone in the brand can read agent chats and missions, so what a person earns is never put into them.
  description: "How many people earn commission, how many approvals wait, how many people are waiting to be paid, and how many paid sales have no seller. Amounts and names are private: send the person to Money, Commission to see them. You cannot change rates, teams, goals or sales, approve anything, or pay anyone.",
  run: (ctx) => guarded(async () => {
    const [people, approvals, all, missed] = await Promise.all([listSellers(ctx.workspaceId), groups(ctx.workspaceId, { status: ["pending"] }), balances(ctx.workspaceId), withoutSeller(ctx.workspaceId)]), waiting = new Set(all.filter((b) => Number(b.payable) > 0).map((b) => b.seller_id)).size;
    return ok({ earnCommission: people.filter((p) => p.active).length, approvalsWaiting: approvals.length, peopleWaiting: waiting, paidSalesWithoutSeller: missed.length, url: "/money?view=commission" }, `${waiting} waiting to be paid`);
  }),
});
def({
  id: "help_guide", title: "Help guide", permission: "read", input: z.object({ question: z.string().trim().min(2).max(300) }).strict(),
  description: "Steps from Torch's own help guide, for a question about how to do something in Torch. Give these steps as they are and never invent a button. When nothing fits, say so and send the person to Help, where they can ask a person.",
  run: (_ctx, i) => guarded(async () => { const l = findHelp(i.question, { max: 3 }); return ok({ answers: l.map((a) => ({ title: a.title, steps: a.steps.map(plainStep), goodToKnow: (a.good ?? []).map(plainStep), url: `/help?a=${a.id}` })), askAPerson: "/help" }, l.length ? l.map((a) => a.title).join(", ") : "Nothing in the guide fits"); }),
});
def({
  id: "bills_overview", title: "Bills to pay", permission: "read", input: Empty,
  description: "Bills the business has not paid yet: who, what for, amount left, due date and days late, and bills that repeat. Say which one to pay first. You cannot pay a bill or write one down. What the business earned is private to the owner: send them to Money, Report.",
  run: (ctx) => guarded(async () => {
    const [bills, repeats] = await Promise.all([openBills(ctx.workspaceId), listRepeats(ctx.workspaceId)]), late = bills.filter((b) => b.days_late > 0).length;
    return ok({ toPay: bills.slice(0, 40).map((b) => ({ to: b.supplier, for: b.category, left: show(Number(b.amount) - Number(b.paid), b.currency), due: b.due_on, daysLate: b.days_late > 0 ? b.days_late : null })), repeating: repeats.slice(0, 40).map((r) => ({ to: r.supplier, for: r.category, amount: show(r.amount, r.currency), every: r.every })), url: "/money?view=expenses", reportUrl: "/money?view=report" }, `${bills.length} to pay, ${late} late`);
  }),
});
def({
  id: "payroll_overview", title: "Payroll", permission: "read", input: Empty,
  description: "How many people are on the payroll, how many pays wait for the owner's approval, and how many approved pays are not paid yet. Names and amounts are private: send the owner to Money, Payroll. You cannot change salaries, approve or pay anyone, or advise on tax.",
  run: (ctx) => guarded(async () => {
    const [people, waiting, slips] = await Promise.all([listStaff(ctx.workspaceId), drafts(ctx.workspaceId), listSlips(ctx.workspaceId, { limit: 500 })]), unpaid = slips.filter((s) => !s.skipped && !s.payment_id && Number(s.net) > 0).length;
    return ok({ people: people.filter((p) => !p.ends_on).length, waitingForApproval: waiting.length, approvedNotPaid: unpaid, url: "/money?view=payroll" }, `${waiting.length} waiting for approval, ${unpaid} to be paid`);
  }),
});
def({
  id: "invoice_draft", title: "Draft an invoice or quote", permission: "draft",
  description: "Drafts an invoice or quote from products that already have a saved price. You cannot enter a price, discount, tax or delivery fee: the owner adds those before sending. If a product has no saved price, ask the owner to add it. Use instalments only when the owner or the customer asked to pay in parts; the parts are equal and have no extra charge.",
  input: z.object({ kind: z.enum(["quote", "invoice"]), contactId: uuid, items: z.array(z.object({ productId: uuid.describe("Id of a product, or itemId of one option from stock_levels"), quantity: z.number().int().min(1).max(1000) }).strict()).min(1).max(20), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), threadId: uuid.nullable().default(null),
    instalments: z.object({ count: z.number().int().min(2).max(MAX_PARTS), firstOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), every: z.enum(["week", "twoWeeks", "month"]) }).strict().nullable().default(null) }).strict(),
  run: (ctx, i) => guarded(async () => {
    const products = new Map((await q<{ id: string; name: string; price: string | null; currency: string | null }>(`SELECT id, name, price::text, currency FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND id=ANY($2::uuid[])`, [ctx.workspaceId, i.items.map((x) => x.productId)])).map((p) => [p.id, p]));
    // One size or colour is chosen by its own id, and has its own saved price. Without this, agents that looked at the stock could not draft anything.
    const options = new Map((await listVariants(ctx.workspaceId)).map((v) => [v.id, v]));
    const items = [], used = new Set<string | null>();
    for (const x of i.items) {
      const v = options.get(x.productId), p = products.get(x.productId) ?? (v && { id: null, name: label(v.product, v.name), currency: v.currency }), unitPrice = v ? Number(v.price) || null : products.get(x.productId)?.price ? toMinor(products.get(x.productId)!.price!) : null;
      if (!p) return fail("PRODUCT_NOT_FOUND", "That product does not exist or is archived");
      if (!unitPrice || !p.currency) return fail("NO_PRICE", `${p.name} has no saved price. The owner must add one first.`);
      items.push({ name: p.name, quantity: x.quantity, unitPrice, productId: p.id }); used.add(p.currency);
    }
    const currencies = used, currency = [...currencies][0]!;
    if (currencies.size > 1) return fail("MIXED_CURRENCY", "These products are priced in different currencies. Make one draft for each.");
    if (!(CURRENCIES as readonly string[]).includes(currency)) return fail("CURRENCY", `Invoices support ${CURRENCIES.join(", ")}, not ${currency}`);
    const r = await createDoc(ctx.workspaceId, actor(ctx), { kind: i.kind, contactId: i.contactId, currency, content: { items, dueOn: i.instalments ? null : i.dueOn, plan: i.instalments ? splitParts(items.reduce((n, x) => n + x.quantity * x.unitPrice, 0), i.instalments.count, i.instalments.firstOn, i.instalments.every) : [] }, source: i.threadId ? { type: "thread", id: i.threadId } : null });
    const d = (await getDoc(ctx.workspaceId, r.id)).invoice;
    return ok({ invoiceId: r.id, number: d.number, customer: named(d.customer), total: show(d.total, d.currency), url: `/money/${r.id}` }, `${d.number} drafted for ${show(d.total, d.currency)}. Nothing was sent.`);
  }),
});
def({
  id: "invoice_send", title: "Send an invoice or quote", permission: "control", sensitive: true,
  input: z.object({ invoiceId: uuid, number: z.string().max(20), customer: z.string().max(200), total: z.string().max(40), instalments: z.string().max(4000).default("none") }).strict(),
  description: "Asks the owner to approve sending an invoice or quote to the customer. Copy number, customer, total and instalments from invoice_details; if any of them changed before approval, nothing is sent.",
  run: (ctx, i) => guarded(async () => {
    if (!ctx.userId) return fail("NEEDS_PERSON", "A person must approve this");
    const { invoice: d, versions } = await getDoc(ctx.workspaceId, i.invoiceId);
    if (d.number !== i.number || named(d.customer) !== i.customer || show(versions[0]!.total, d.currency) !== i.total || partsText(versions[0]!.content, d.currency) !== i.instalments) return fail("CHANGED", "The invoice is not the one that was described. Read it again and ask again.");
    if (d.sent_version === d.current_version) return fail("ALREADY_SENT", "This version was already sent. Use a reminder instead.");
    const r = await sendDoc(ctx.workspaceId, ctx.userId, i.invoiceId, true);
    return r.sent ? ok({ invoiceId: i.invoiceId }, `${d.number} is queued by ${"via" in r ? r.via : "message"}`) : fail("NOT_SENT", `The link is ready, but no message went out. ${r.reason}. The owner can share the link from Money.`);
  }),
});
def({
  id: "invoice_remind", title: "Send a payment reminder", permission: "control", sensitive: true,
  input: z.object({ invoiceId: uuid, number: z.string().max(20), customer: z.string().max(200), owed: z.string().max(40) }).strict(),
  description: "Asks the owner to approve one payment reminder with fixed, polite wording. Paystack is checked first, disputed or paid invoices are never reminded, and there is at most one reminder a day. Copy number, customer and owed from invoice_details.",
  run: (ctx, i) => guarded(async () => {
    const { invoice: d } = await getDoc(ctx.workspaceId, i.invoiceId);
    if (d.number !== i.number || named(d.customer) !== i.customer || show(owed(d), d.currency) !== i.owed) return fail("CHANGED", "The amount owed or the customer changed. Read the invoice again.");
    const r = await remind(ctx.workspaceId, i.invoiceId, "manual", DateTime.now().setZone(ctx.tz).toISODate()!);
    return r.queued ? ok({ invoiceId: i.invoiceId }, `Reminder queued for ${d.number}`) : fail("NOT_SENT", r.reason ?? "No reminder was sent");
  }),
});
