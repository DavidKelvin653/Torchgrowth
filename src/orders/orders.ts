import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { CURRENCIES } from "@/lib/minor";
import { cancelDocIn, Content, counterInvoice, insertDoc, invoiceFromQuoteIn, lockInvoice, markSent, saveDocIn, type Invoice } from "@/payments/invoices";
import { recordManual } from "@/payments/payments";
import { sendDoc, tellAboutOrder, type OrderKind } from "@/payments/reminders";
import { label, move } from "./stock";

/**
 * Orders. An order is a quote the customer confirms, then an invoice they pay, plus where to deliver and which stock it uses.
 * Money is never decided here: `docChanged` follows what the invoice says. The order of locks is always document, order, numbering, stock.
 */
export type OrderStatus = "new" | "confirmed" | "paid" | "ready" | "delivered" | "cancelled";
export type Order = { id: string; workspace_id: string; number: string; contact_id: string | null; thread_id: string | null; status: OrderStatus; walk_in: boolean; test: boolean; currency: string; subtotal: string; discount: string; address: string | null; quote_id: string | null; invoice_id: string | null; stock_state: "none" | "reserved" | "taken"; sold_by: string | null; created_by: string; created_at: Date; confirmed_at: Date | null; paid_at: Date | null; ready_at: Date | null; delivered_at: Date | null; cancelled_at: Date | null; ready_by: string | null; step: string | null; work_note: string | null; courier: string | null; sent_out_at: Date | null; sample_name: string | null };
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => { const x = new Date(`${d}T00:00:00Z`); return !Number.isNaN(x.getTime()) && x.toISOString().startsWith(d); }, "Choose a real date");
const Amount = z.number().int().min(0).max(1e13);
const Item = z.object({ variantId: z.string().uuid().nullable().default(null), name: z.string().trim().min(1).max(160).optional(), quantity: z.number().int().min(1).max(10_000), unitPrice: Amount }).strict().refine((x) => x.variantId || x.name, "Name every item");
const Body = { items: z.array(Item).min(1, "Add at least one item").max(50), discount: Amount.default(0), delivery: Amount.default(0), deposit: Amount.default(0), note: z.string().trim().max(1000).nullable().default(null), address: z.string().trim().max(500).nullable().default(null), readyBy: Day.nullable().default(null), workNote: z.string().trim().max(1000).nullable().default(null) };
export const OrderInput = z.object({ contactId: z.string().uuid(), threadId: z.string().uuid().nullable().default(null), currency: z.enum(CURRENCIES), test: z.boolean().default(false), ...Body }).strict();
export const OrderChange = z.object(Body).strict();
type Lines = z.infer<typeof OrderChange>;

async function resolve(c: PoolClient, workspaceId: string, currency: string, b: Lines) {
  const items: { variantId: string | null; productId: string | null; name: string; quantity: number; unitPrice: number; cost: string | null }[] = [];
  for (const i of b.items) {
    if (!i.variantId) { items.push({ variantId: null, productId: null, name: i.name!, quantity: i.quantity, unitPrice: i.unitPrice, cost: null }); continue; }
    const v = await q1<{ product_id: string; product: string; name: string; cost: string | null; currency: string | null }>(`SELECT v.product_id, p.name product, v.name, v.cost, p.currency FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.workspace_id=$1 AND v.id=$2 AND v.archived_at IS NULL`, [workspaceId, i.variantId], c);
    if (!v) throw notFound("Item");
    if (v.currency && v.currency !== currency) throw new AppError("MIXED_CURRENCY", `${v.product} is priced in ${v.currency}`, 422);
    items.push({ variantId: i.variantId, productId: v.product_id, name: label(v.product, v.name).slice(0, 160), quantity: i.quantity, unitPrice: i.unitPrice, cost: v.cost });
  }
  const content = Content.parse({ items: items.map(({ name, quantity, unitPrice, productId }) => ({ name, quantity, unitPrice, productId })), discount: b.discount, delivery: b.delivery, deposit: b.deposit, note: b.note });
  return { items, content, subtotal: items.reduce((n, i) => n + i.quantity * i.unitPrice, 0) };
}
const saveItems = async (c: PoolClient, orderId: string, items: Awaited<ReturnType<typeof resolve>>["items"]) => { for (const i of items) await q(`INSERT INTO open_order_items(order_id, variant_id, name, quantity, unit_price, unit_cost) VALUES ($1,$2,$3,$4,$5,$6)`, [orderId, i.variantId, i.name, i.quantity, i.unitPrice, i.cost], c); };
async function nextNumber(c: PoolClient, workspaceId: string) {
  const r = await q1<{ n: number }>(`INSERT INTO payment_settings(workspace_id, next_order) VALUES ($1,2) ON CONFLICT (workspace_id) DO UPDATE SET next_order=payment_settings.next_order+1 RETURNING next_order-1 n`, [workspaceId], c);
  return `ORD-${String(r!.n).padStart(4, "0")}`;
}
const personOf = (actor: string) => (actor.startsWith("user:") ? actor.slice(5) : null);

export async function createOrder(workspaceId: string, actor: string, raw: unknown) {
  const b = OrderInput.parse(raw);
  return tx((c) => createIn(c, workspaceId, actor, b));
}
/** An example has a name instead of a customer, is always practice, and has its own numbers, so it never touches real records. */
export async function createIn(c: PoolClient, workspaceId: string, actor: string, b: Omit<z.infer<typeof OrderInput>, "contactId"> & { contactId: string | null }, sample?: { name: string; number: string }) {
    if (!sample && !(await q1(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, b.contactId], c))) throw notFound("Customer");
    let test = b.test || Boolean(sample);
    if (b.threadId) {
      const t = await q1<{ simulated: boolean | null }>(`SELECT (SELECT m.simulated FROM inbox_messages m WHERE m.thread_id=t.id AND m.direction='in' ORDER BY m.at DESC LIMIT 1) simulated FROM inbox_threads t WHERE t.workspace_id=$1 AND t.id=$2 AND t.contact_id=$3`, [workspaceId, b.threadId, b.contactId], c);
      if (!t) throw notFound("Conversation");
      test ||= t.simulated === true; // an order from a simulated chat is always practice
    }
    const r = await resolve(c, workspaceId, b.currency, b);
    const quoteId = await insertDoc(c, workspaceId, actor, { kind: "quote", contactId: b.contactId, currency: b.currency, test, content: r.content, sourceType: b.threadId ? "thread" : null, sourceId: b.threadId, number: sample?.number });
    const o = (await q1<{ id: string; number: string }>(`INSERT INTO open_orders(workspace_id, number, contact_id, thread_id, test, currency, subtotal, discount, address, quote_id, sold_by, created_by, ready_by, work_note, sample_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id, number`,
      [workspaceId, sample?.number ?? await nextNumber(c, workspaceId), b.contactId, b.threadId, test, b.currency, r.subtotal, b.discount, b.address || null, quoteId, personOf(actor), actor, b.readyBy, b.workNote || null, sample?.name ?? null], c))!;
    await saveItems(c, o.id, r.items);
    await audit({ workspaceId, actor, action: "order.create", entityType: "open_order", entityId: o.id }, c);
    return { id: o.id, number: o.number, quoteId, test };
}
const plainOrder = async (workspaceId: string, id: string) => { const o = await q1<Order>(`SELECT * FROM open_orders WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]); if (!o) throw notFound("Order"); return o; };
/** Only before the customer confirms. A summary that was already sent has to be sent again. */
export async function changeOrder(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = OrderChange.parse(raw), o = await plainOrder(workspaceId, id);
  return tx(async (c) => {
    const quote = await lockInvoice(c, workspaceId, o.quote_id!), now = (await q1<Order>(`SELECT * FROM open_orders WHERE id=$1 FOR UPDATE`, [id], c))!;
    if (now.status !== "new") throw new AppError("CONFIRMED", "The customer already confirmed this order. Cancel it and make a new one.", 409);
    const r = await resolve(c, workspaceId, o.currency, b);
    await saveDocIn(c, workspaceId, actor, quote.id, r.content);
    await q(`UPDATE open_orders SET subtotal=$2, discount=$3, address=$4, ready_by=$5, work_note=$6 WHERE id=$1`, [id, r.subtotal, b.discount, b.address || null, b.readyBy, b.workNote || null], c);
    await q(`DELETE FROM open_order_items WHERE order_id=$1`, [id], c); await saveItems(c, id, r.items);
    return { id };
  });
}
/** Sends the summary, or only makes its link ready for sharing by hand. */
export async function sendOrder(workspaceId: string, userId: string, id: string, message: boolean) {
  const o = await plainOrder(workspaceId, id);
  if (o.status !== "new") throw new AppError("CONFIRMED", "This order is already confirmed", 409);
  return sendDoc(workspaceId, userId, o.quote_id!, message);
}

const EFFECT = { none: [0, 0], reserved: [0, 1], taken: [-1, 0] } as const;
async function stockTo(c: PoolClient, o: Order, to: keyof typeof EFFECT, actor: string) {
  if (o.stock_state === to) return;
  if (!o.test) {
    const items = await q<{ variant_id: string; n: number }>(`SELECT variant_id, sum(quantity)::int n FROM open_order_items WHERE order_id=$1 AND variant_id IS NOT NULL GROUP BY 1 ORDER BY 1`, [o.id], c), [a, b] = [EFFECT[o.stock_state], EFFECT[to]];
    const kind = to === "reserved" && o.stock_state === "none" ? "reserved" : to === "taken" ? "sold" : o.stock_state === "taken" ? "returned" : "released";
    for (const i of items) await move(c, { workspaceId: o.workspace_id, variantId: i.variant_id, kind, change: (b[0] - a[0]) * i.n, reserve: (b[1] - a[1]) * i.n, actor, orderId: o.id });
  }
  await q(`UPDATE open_orders SET stock_state=$2 WHERE id=$1`, [o.id, to], c); o.stock_state = to;
}
/** The quote is already accepted and locked. Sets the stock aside and makes the invoice at exactly the confirmed prices. */
async function confirmIn(c: PoolClient, workspaceId: string, quoteId: string, actor: string) {
  const o = await q1<Order>(`SELECT * FROM open_orders WHERE workspace_id=$1 AND quote_id=$2 FOR UPDATE`, [workspaceId, quoteId], c);
  if (!o) return null;
  if (o.status !== "new") throw new AppError("NOT_NEW", `This order is already ${o.status}`, 409);
  // Numbering first, stock last, as in a counter sale: the same order everywhere, so two sales never wait for each other.
  // The rest of the money is due on the day the order was promised, or today if that day has passed.
  const due = (await q1<{ d: string | null }>(`SELECT to_char(CASE WHEN o.ready_by IS NOT NULL THEN GREATEST(o.ready_by, (now() AT TIME ZONE w.timezone)::date) END,'YYYY-MM-DD') d FROM open_orders o JOIN workspaces w ON w.id=o.workspace_id WHERE o.id=$1`, [o.id], c))!.d;
  const inv = await invoiceFromQuoteIn(c, workspaceId, actor, quoteId, due);
  await markSent(c, workspaceId, actor, inv.id);
  await stockTo(c, o, "reserved", actor);
  await q(`UPDATE open_orders SET status='confirmed', confirmed_at=now(), invoice_id=$2 WHERE id=$1`, [o.id, inv.id], c);
  await audit({ workspaceId, actor, action: "order.confirm", entityType: "open_order", entityId: o.id }, c);
  return o;
}
/** Called inside the transaction in which the customer answers on the summary page. */
export async function customerConfirmed(c: PoolClient, workspaceId: string, quoteId: string) {
  // Someone is editing the order: what the customer read is no longer what would be packed.
  if (await q1(`SELECT 1 FROM open_orders o JOIN invoices i ON i.id=o.quote_id WHERE o.quote_id=$1 AND i.sent_version IS DISTINCT FROM i.current_version`, [quoteId], c)) throw new AppError("CHANGING", "The shop is changing this order. Please wait for the new summary.", 409);
  const o = await confirmIn(c, workspaceId, quoteId, "customer:link");
  if (o) await notify({ workspaceId, severity: "success", kind: "orders", message: `${o.test ? "[TEST] " : ""}The customer confirmed ${o.number}.`, entityType: "open_order", entityId: o.id }, c);
}
/** For a customer who said yes in the chat, on the phone or in the shop. */
export async function confirmOrder(workspaceId: string, actor: string, id: string) {
  const o = await plainOrder(workspaceId, id);
  return tx(async (c) => {
    const quote = await lockInvoice(c, workspaceId, o.quote_id!);
    if (o.status !== "new") throw new AppError("NOT_NEW", `This order is already ${o.status}`, 409);
    if (quote.sent_version !== quote.current_version) await markSent(c, workspaceId, actor, quote.id);
    await q(`UPDATE invoices SET status='accepted', updated_at=now() WHERE id=$1`, [quote.id], c);
    await confirmIn(c, workspaceId, quote.id, actor);
    return { id };
  });
}

/** Follows the document. Runs in the same transaction as every change of a quote or invoice, whoever made it. */
export async function docChanged(c: PoolClient, i: Pick<Invoice, "id" | "kind">, status: string, actor = "system") {
  const o = await q1<Order>(`SELECT * FROM open_orders WHERE ${i.kind === "quote" ? "quote_id" : "invoice_id"}=$1 FOR UPDATE`, [i.id], c);
  if (!o || o.status === "cancelled") return;
  const gone = o.status === "delivered", cancel = async () => { await stockTo(c, o, "none", actor); await q(`UPDATE open_orders SET status='cancelled', cancelled_at=now(), paid_at=NULL WHERE id=$1`, [o.id], c); };
  if (i.kind === "quote") { if (o.status === "new" && (status === "cancelled" || status === "declined")) await cancel(); return; }
  if (status === "cancelled" || status === "refunded") {
    // Goods that left the shop are not back because the money went back. A person says so when they are.
    if (gone) { if (status === "refunded") await notify({ workspaceId: o.workspace_id, severity: "warning", kind: "orders", message: `${o.number} was refunded after delivery. If the goods came back, add them to your stock.`, entityType: "open_order", entityId: o.id }, c); }
    else await cancel();
  } else if (status === "paid") {
    await stockTo(c, o, "taken", actor);
    await q(`UPDATE open_orders SET paid_at=COALESCE(paid_at, now()), status=CASE WHEN status='confirmed' THEN CASE WHEN walk_in THEN 'delivered' ELSE 'paid' END ELSE status END, delivered_at=CASE WHEN walk_in THEN COALESCE(delivered_at, now()) ELSE delivered_at END WHERE id=$1`, [o.id], c);
  } else if (o.paid_at) { // a payment was taken back, for example one recorded by mistake
    await q(`UPDATE open_orders SET paid_at=NULL, status=CASE WHEN status='paid' THEN 'confirmed' ELSE status END WHERE id=$1`, [o.id], c);
    if (!gone) await stockTo(c, o, "reserved", actor);
  }
}
/** Ready, or handed over. Goods that leave before they are paid for leave the stock too, and the invoice stays open. */
export async function setProgress(workspaceId: string, actor: string, id: string, to: "ready" | "delivered") {
  const o0 = await plainOrder(workspaceId, id);
  if (!o0.invoice_id) throw new AppError("NOT_CONFIRMED", "The customer has not confirmed this order yet", 409);
  return tx(async (c) => {
    const inv = await lockInvoice(c, workspaceId, o0.invoice_id!), o = (await q1<Order>(`SELECT * FROM open_orders WHERE id=$1 FOR UPDATE`, [id], c))!;
    if (to === "ready" ? !["confirmed", "paid"].includes(o.status) : !["confirmed", "paid", "ready"].includes(o.status)) throw new AppError("WRONG_STEP", `This order is already ${o.status}`, 409);
    if (to === "delivered") await stockTo(c, o, "taken", actor);
    // Finished later than promised: the balance is due from today, not from a day on which there was nothing to collect.
    if (to === "ready") await q(`UPDATE invoices i SET due_on=(now() AT TIME ZONE w.timezone)::date FROM workspaces w WHERE i.id=$1 AND w.id=i.workspace_id AND i.status IN ('sent','part_paid') AND jsonb_array_length(i.plan)=0 AND i.due_on < (now() AT TIME ZONE w.timezone)::date`, [inv.id], c);
    await q(`UPDATE open_orders SET status=$2, ${to}_at=now(), step=NULL WHERE id=$1`, [id, to], c);
    await audit({ workspaceId, actor, action: `order.${to}`, entityType: "open_order", entityId: id, metadata: { invoice: inv.status } }, c);
    return { id };
  });
}
/** Where a confirmed order is in the workshop. The stages are the shop's own words. */
export async function setStep(workspaceId: string, actor: string, id: string, step: string | null) {
  const steps = (await (await import("./packs")).getPack(workspaceId))?.steps ?? [];
  if (step !== null && !steps.includes(step)) throw new AppError("UNKNOWN_STEP", "That stage is not in your list any more", 422);
  const r = await q1(`UPDATE open_orders SET step=$3 WHERE workspace_id=$1 AND id=$2 AND status IN ('confirmed','paid') RETURNING id`, [workspaceId, id, step]);
  if (!r) { await plainOrder(workspaceId, id); throw new AppError("WRONG_STEP", "Only a confirmed order that is not ready yet has a stage", 409); }
  await audit({ workspaceId, actor, action: "order.step", entityType: "open_order", entityId: id, metadata: { step } });
  return { id };
}
export const PlanInput = z.object({ readyBy: Body.readyBy, workNote: Body.workNote }).strict();
/** After the customer confirmed, the promised date can still move. The date the balance is due moves with it, unless parts with their own dates were agreed. Prices never do. */
export async function setPlan(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = PlanInput.parse(raw), o0 = await plainOrder(workspaceId, id);
  if (!o0.invoice_id) throw new AppError("NOT_CONFIRMED", "The customer has not confirmed this order yet. Use Edit.", 409);
  return tx(async (c) => {
    const inv = await lockInvoice(c, workspaceId, o0.invoice_id!), o = (await q1<Order>(`SELECT * FROM open_orders WHERE id=$1 FOR UPDATE`, [id], c))!;
    if (o.status === "delivered" || o.status === "cancelled") throw new AppError("CLOSED", `This order is already ${o.status}`, 409);
    await q(`UPDATE open_orders SET ready_by=$2, work_note=$3 WHERE id=$1`, [id, b.readyBy, b.workNote || null], c);
    await q(`UPDATE invoices SET due_on=$2, updated_at=now() WHERE id=$1 AND status IN ('sent','part_paid') AND jsonb_array_length(plan)=0`, [inv.id, b.readyBy], c);
    await audit({ workspaceId, actor, action: "order.plan", entityType: "open_order", entityId: id, metadata: { readyBy: b.readyBy } }, c);
    return { id };
  });
}
/** With the rider. The goods still count as in the shop until they are delivered, unless they are already paid for. */
export async function sendOut(workspaceId: string, actor: string, id: string, raw: unknown) {
  const courier = z.string().trim().max(160).nullable().parse(raw) || null;
  const r = await q1(`UPDATE open_orders SET sent_out_at=now(), courier=$3 WHERE workspace_id=$1 AND id=$2 AND status='ready' RETURNING id`, [workspaceId, id, courier]);
  if (!r) { await plainOrder(workspaceId, id); throw new AppError("WRONG_STEP", "Mark the order as ready first", 409); }
  await audit({ workspaceId, actor, action: "order.sent_out", entityType: "open_order", entityId: id });
  return { id };
}
/** What there is to tell the customer right now, if anything. */
export const newsOf = (o: Pick<Order, "status" | "step" | "sent_out_at">): OrderKind | null => (o.status === "ready" ? (o.sent_out_at ? "order_out" : "order_ready") : ["confirmed", "paid"].includes(o.status) && /fitting/i.test(o.step ?? "") ? "order_fitting" : null);
export async function tellCustomer(workspaceId: string, id: string, kind: string) {
  const o = await plainOrder(workspaceId, id), news = newsOf(o);
  if (!news || news !== kind || !o.invoice_id) throw new AppError("CHANGED", "The order changed. Look at it again before you tell the customer.", 409);
  return tellAboutOrder(workspaceId, o.invoice_id, news, o.number);
}
export async function cancelOrder(workspaceId: string, actor: string, id: string) {
  const o = await plainOrder(workspaceId, id);
  if (o.status === "delivered" || o.status === "cancelled") throw new AppError("CLOSED", `This order is already ${o.status}`, 409);
  await tx(async (c) => { await cancelDocIn(c, workspaceId, actor, o.invoice_id ?? o.quote_id!); await audit({ workspaceId, actor, action: "order.cancel", entityType: "open_order", entityId: id }, c); });
}

export const CounterInput = z.object({ key: z.string().uuid(), currency: z.enum(CURRENCIES), items: Body.items, discount: Amount.default(0), source: z.enum(["cash", "transfer", "card_terminal"]) }).strict();
/** A sale at the counter: paid and handed over at once, under the name of the person who is signed in. Safe to send twice. */
export async function counterSale(workspaceId: string, user: { id: string; name: string }, raw: unknown, anyPrice = true) {
  const b = CounterInput.parse(raw), actor = `user:${user.id}`;
  const made = await tx(async (c) => {
    await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`counter:${workspaceId}:${b.key}`], c);
    const had = await q1<{ id: string; invoice_id: string }>(`SELECT id, invoice_id FROM open_orders WHERE workspace_id=$1 AND request_key=$2`, [workspaceId, b.key], c);
    if (had) return had;
    if (!anyPrice) {
      const saved = new Map((await q<{ id: string; price: string | null }>(`SELECT v.id, COALESCE(v.price, round(p.price*100)::bigint)::text price FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.workspace_id=$1`, [workspaceId], c)).map((v) => [v.id, Number(v.price)]));
      if (b.discount > 0 || b.items.some((i) => !i.variantId || saved.get(i.variantId) !== i.unitPrice)) throw new AppError("SAVED_PRICE", "Sell at the saved price. A manager can sell at another price.", 403);
    }
    const r = await resolve(c, workspaceId, b.currency, { items: b.items, discount: b.discount, delivery: 0, deposit: 0, note: null, address: null, readyBy: null, workNote: null });
    const invoiceId = await counterInvoice(c, workspaceId, actor, b.currency, r.content);
    const o = (await q1<Order>(`INSERT INTO open_orders(workspace_id, number, status, walk_in, currency, subtotal, discount, invoice_id, sold_by, created_by, request_key, confirmed_at) VALUES ($1,$2,'confirmed',true,$3,$4,$5,$6,$7,$8,$9,now()) RETURNING *`, [workspaceId, await nextNumber(c, workspaceId), b.currency, r.subtotal, b.discount, invoiceId, user.id, actor, b.key], c))!;
    await saveItems(c, o.id, r.items);
    await stockTo(c, o, "reserved", actor);
    return { id: o.id, invoice_id: invoiceId };
  });
  const inv = (await q1<{ total: string; status: string }>(`SELECT total, status FROM invoices WHERE id=$1`, [made.invoice_id]))!;
  if (inv.status === "sent") await recordManual(workspaceId, user, { invoiceId: made.invoice_id, source: b.source, amount: Number(inv.total), paidAt: new Date().toISOString(), key: b.key });
  return { id: made.id };
}

// ---- reading ----------------------------------------------------------------------------------------
export type OrderRow = Order & { customer: string | null; items: string; total: string; owed: string; money: string; deposit: string; received: string };
const LIST = `SELECT o.*, to_char(o.ready_by,'YYYY-MM-DD') ready_by, COALESCE(c.name, o.sample_name) customer, (SELECT string_agg(CASE WHEN i.quantity>1 THEN i.quantity || ' × ' ELSE '' END || i.name, '; ' ORDER BY i.id) FROM open_order_items i WHERE i.order_id=o.id) items, d.total::text total, (d.total-d.received)::text owed, d.status money, d.deposit::text deposit, d.received::text received FROM open_orders o JOIN invoices d ON d.id=COALESCE(o.invoice_id, o.quote_id) LEFT JOIN contacts c ON c.id=o.contact_id WHERE o.workspace_id=$1`;
export const listOrders = (workspaceId: string, view: "open" | "done" | "cancelled" = "open") => q<OrderRow>(`${LIST} AND CASE $2 WHEN 'open' THEN o.status IN ('new','confirmed','paid','ready') WHEN 'done' THEN o.status='delivered' ELSE o.status='cancelled' END ORDER BY CASE WHEN $2='open' THEN array_position(ARRAY['paid','ready','confirmed','new'], o.status) END, CASE WHEN $2='open' THEN o.ready_by END, o.created_at DESC LIMIT 200`, [workspaceId, view]);
export async function getOrder(workspaceId: string, id: string) {
  const o = await q1<OrderRow & { phone: string | null; seller: string | null }>(LIST.replace("SELECT o.*,", "SELECT o.*, c.phone, (SELECT email FROM users WHERE id=o.sold_by) seller,") + ` AND o.id=$2`, [workspaceId, id]);
  if (!o) throw notFound("Order");
  const items = await q<{ variant_id: string | null; name: string; quantity: number; unit_price: string }>(`SELECT variant_id, name, quantity, unit_price::text unit_price FROM open_order_items WHERE order_id=$1 ORDER BY id`, [id]);
  return { order: o, items };
}
/** A document that belongs to an order is changed through the order, so items, stock and price stay together. */
export async function refuseIfOrder(workspaceId: string, docId: string) {
  const o = await q1<{ number: string }>(`SELECT number FROM open_orders WHERE workspace_id=$1 AND (quote_id=$2 OR invoice_id=$2)`, [workspaceId, docId]);
  if (o) throw new AppError("PART_OF_ORDER", `This belongs to ${o.number}. Change the order instead.`, 409);
}
