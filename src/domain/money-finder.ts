import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { show } from "@/lib/minor";
import { nextAmount, type Invoice } from "@/payments/invoices";
import { shareText } from "@/payments/reminders";
import { canMessage } from "./customers";
import { primaryCurrency } from "./metrics";
import { customerValue } from "./value";

/**
 * Money Finder: one list of money within reach, from records Torch already has. Real records only. Each item has one action a
 * person takes. The order uses the amount and a fixed starting weight per kind; it is a rule, not a prediction, and the page says so.
 */
export type FinderAction = { type: "remind"; invoiceId: string } | { type: "share"; url: string; label: string } | { type: "open"; href: string; label: string } | { type: "mission"; proposalId: string };
export type FinderItem = { key: string; kind: "invoice" | "promise" | "quote" | "chat" | "regular" | "cart" | "opportunity"; title: string; detail: string; amount: string | null; amountLabel: string | null; action: FinderAction };
const WEIGHT = { late30: 0.8, late60: 0.6, older: 0.3, noDate: 0.6, quote: 0.4, regular: 0.3, chat: 0.2, cart: 0.1 };
const TODAY = `(now() AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date`;
const minor = (v: number) => Math.round(v * 100);
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const wa = (phone: string, text: string): FinderAction => ({ type: "share", url: `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`, label: "Write on your WhatsApp" });

/** A person writes to one customer from their own phone or mailbox, and only when that customer agreed to such messages. */
async function writeTo(workspaceId: string, contactId: string, subject: string, text: string): Promise<FinderAction | null> {
  const w = await canMessage(workspaceId, contactId, "whatsapp", "marketing");
  if (w.ok) return wa(w.address, text);
  const m = await canMessage(workspaceId, contactId, "email", "marketing");
  return m.ok ? { type: "share", url: `mailto:${encodeURIComponent(m.address)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`, label: "Write an email" } : null;
}

type Doc = Invoice & { customer: string | null; phone: string | null; days_late: number | null; tried: boolean; promise: boolean };
export async function moneyFinder(workspaceId: string, limit = 50): Promise<FinderItem[]> {
  const brand = (await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [workspaceId]))!.name;
  const [docs, chats, carts, value, proposals, typical, hidden, currency0] = await Promise.all([
    // A customer who asked not to be contacted has no phone here, so nothing offers to write to them.
    q<Doc>(`SELECT i.*, to_char(i.due_on,'YYYY-MM-DD') due_on, c.name customer, CASE WHEN c.phone IS NOT NULL AND NOT EXISTS (SELECT 1 FROM suppressions x WHERE x.workspace_id=i.workspace_id AND x.channel='whatsapp' AND x.address=c.phone) THEN c.phone END phone, ${TODAY}-i.due_on days_late,
        EXISTS (SELECT 1 FROM invoice_reminders r WHERE r.invoice_id=i.id AND r.for_date=${TODAY} AND r.status='not_sent') tried, EXISTS (SELECT 1 FROM payment_promises p WHERE p.invoice_id=i.id AND p.status='suggested') promise
      FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.workspace_id=$1 AND NOT i.test AND i.disputed_at IS NULL AND (
        (i.kind='invoice' AND i.status IN ('sent','part_paid') AND i.total > i.received AND (i.due_on < ${TODAY} OR (i.due_on IS NULL AND i.sent_at < now() - interval '3 days'))
          AND NOT EXISTS (SELECT 1 FROM payment_promises p WHERE p.invoice_id=i.id AND p.status='confirmed' AND p.promised_on >= ${TODAY})
          AND NOT EXISTS (SELECT 1 FROM invoice_reminders r WHERE r.invoice_id=i.id AND r.status='queued' AND r.for_date > ${TODAY}-3))
        OR (i.kind='quote' AND i.status='sent' AND i.sent_at BETWEEN now() - interval '60 days' AND now() - interval '3 days')) ORDER BY i.total DESC LIMIT 200`, [workspaceId]),
    q<{ id: string; name: string | null; channel: string; hours: number; left_h: number }>(`SELECT t.id, c.name, t.channel, floor(extract(epoch FROM now()-t.waiting_since)/3600)::int hours, floor(24-extract(epoch FROM now()-t.last_inbound_at)/3600)::int left_h FROM inbox_threads t JOIN contacts c ON c.id=t.contact_id WHERE t.workspace_id=$1 AND t.status<>'closed' AND t.waiting_since IS NOT NULL
        AND NOT COALESCE((SELECT m.simulated FROM inbox_messages m WHERE m.thread_id=t.id AND m.direction='in' ORDER BY m.at DESC LIMIT 1), false) ORDER BY t.waiting_since LIMIT 50`, [workspaceId]),
    q<{ id: string; contact_id: string; name: string | null; value: string; currency: string; checkout_url: string | null; days: number }>(`SELECT DISTINCT ON (k.contact_id) k.id, k.contact_id, c.name, k.value::text, k.currency, k.checkout_url, floor(extract(epoch FROM now()-k.abandoned_at)/86400)::int days FROM carts k JOIN contacts c ON c.id=k.contact_id
        WHERE k.workspace_id=$1 AND k.status='abandoned' AND k.value > 0 AND k.abandoned_at BETWEEN now() - interval '30 days' AND now() - interval '3 hours' ORDER BY k.contact_id, k.abandoned_at DESC LIMIT 50`, [workspaceId]),
    customerValue(workspaceId, 200),
    q<{ id: string; kind: string; title: string; discovered: string }>(`SELECT id, kind, title, discovered FROM proposals WHERE workspace_id=$1 AND status='pending' AND origin='radar' AND expires_at > now() AND action->>'type'='mission' AND kind NOT IN ('money_owed','customer_waiting','sales_follow_up') ORDER BY rank DESC LIMIT 8`, [workspaceId]),
    q1<{ v: number | null; n: number; currency: string }>(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY total)::float8 v, count(*)::int n, currency FROM commerce_orders WHERE workspace_id=$1 AND status='paid' AND total > 0 AND occurred_at > now() - interval '180 days' GROUP BY currency ORDER BY 2 DESC LIMIT 1`, [workspaceId]),
    q<{ key: string }>(`SELECT key FROM finder_hidden WHERE workspace_id=$1 AND until > now()`, [workspaceId]),
    primaryCurrency(workspaceId),
  ]);
  // Amounts in different currencies cannot be compared, so the brand's main currency comes first.
  const main = docs.length ? [...docs.reduce((m, d) => m.set(d.currency, (m.get(d.currency) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])[0]![0] : null;
  const currency = currency0 ?? main ?? typical?.currency ?? null;
  const out: { group: number; score: number; item: FinderItem }[] = [];
  const add = (cur: string | null, amount: number, weight: number, item: FinderItem) => out.push({ group: cur === null ? 1 : cur === currency ? 0 : 2, score: amount * weight, item });

  for (const d of docs) {
    const who = d.customer ?? "A customer", late = d.days_late, open: FinderAction = { type: "open", href: `/money/${d.id}`, label: `Open ${d.kind}` };
    if (d.kind === "quote") { add(d.currency, Number(d.total), WEIGHT.quote, { key: `quote:${d.id}`, kind: "quote", title: `${who} has not answered your quote`, detail: `${d.number}, sent ${days(Math.floor((Date.now() - d.sent_at!.getTime()) / 86400_000))} ago.`, amount: show(d.total, d.currency), amountLabel: "quoted", action: d.phone ? wa(d.phone, shareText(d, brand, d.customer)) : open }); continue; }
    const owes = d.plan.length ? nextAmount(d) : Number(d.total) - Number(d.received), weight = late === null ? WEIGHT.noDate : late <= 30 ? WEIGHT.late30 : late <= 60 ? WEIGHT.late60 : WEIGHT.older;
    const base = { amount: show(owes, d.currency), amountLabel: "owed", detail: `${d.number}, ${late === null ? "no due date" : `${days(late)} late`}.` };
    if (d.promise) add(d.currency, owes, weight, { ...base, key: `promise:${d.id}`, kind: "promise", title: `${who} may have promised a pay date`, action: { type: "open", href: "/money", label: "Confirm the date" } });
    else add(d.currency, owes, weight, { ...base, key: `invoice:${d.id}`, kind: "invoice", title: `${who} has not paid`, detail: d.tried ? `${base.detail} Torch could not send today's reminder.` : base.detail, action: !d.tried ? { type: "remind", invoiceId: d.id } : d.phone ? wa(d.phone, shareText(d, brand, d.customer)) : open });
  }
  const sale = typical && typical.n >= 5 && typical.v ? { v: minor(typical.v), currency: typical.currency } : null;
  for (const t of chats) add(sale?.currency ?? null, sale?.v ?? 0, WEIGHT.chat, { key: `chat:${t.id}`, kind: "chat", title: `${t.name ?? "A customer"} is waiting for a reply`, detail: `Waiting ${t.hours < 1 ? "less than an hour" : `${t.hours} hour${t.hours === 1 ? "" : "s"}`}.${t.channel === "whatsapp" ? (t.left_h >= 1 ? ` ${t.left_h} hour${t.left_h === 1 ? "" : "s"} left to answer freely on WhatsApp.` : " WhatsApp now needs an approved template.") : ""}`, amount: sale ? show(sale.v, sale.currency) : null, amountLabel: sale ? "your typical sale" : null, action: { type: "open", href: `/messaging?tab=inbox&t=${t.id}`, label: "Reply" } });
  for (const c of value.currency ? value.customers.filter((x) => x.orders >= 3 && x.risk === "late" && x.value > 0).slice(0, 20) : []) {
    const action = await writeTo(workspaceId, c.id, `Hello from ${brand}`, `Hello${c.name ? ` ${c.name.trim().split(/\s+/)[0]}` : ""}, this is ${brand}. We have not seen you for a while. Is there anything we can get ready for you?`), usual = minor(c.value / c.orders);
    if (action) add(value.currency, usual, WEIGHT.regular, { key: `regular:${c.id}`, kind: "regular", title: `${c.name ?? "A regular customer"} is late to come back`, detail: `${c.orders} orders so far, usually every ${days(c.gap)}. Last order ${days(c.days)} ago.`, amount: show(usual, value.currency!), amountLabel: "usual order", action });
  }
  for (const k of carts) {
    const action = await writeTo(workspaceId, k.contact_id, `Your order at ${brand}`, `Hello${k.name ? ` ${k.name.trim().split(/\s+/)[0]}` : ""}, this is ${brand}. You started an order and did not finish. Can we help?${k.checkout_url ? ` You can continue here: ${k.checkout_url}` : ""}`);
    if (action) add(k.currency, minor(Number(k.value)), WEIGHT.cart, { key: `cart:${k.id}`, kind: "cart", title: `${k.name ?? "A customer"} left an order unfinished`, detail: k.days < 1 ? "Today." : `${days(k.days)} ago.`, amount: show(minor(Number(k.value)), k.currency), amountLabel: "in the cart", action });
  }
  const has = (k: FinderItem["kind"]) => out.some((x) => x.item.kind === k);
  // The Radar's wider ideas come last: they have no amount to compare. One that repeats people already listed is left out here only.
  proposals.filter((p) => !(p.kind === "cart_recovery" && has("cart")) && !(p.kind === "customer_retention" && has("regular"))).forEach((p, n) => out.push({ group: 3, score: -n, item: { key: `opportunity:${p.id}`, kind: "opportunity", title: p.title, detail: p.discovered, amount: null, amountLabel: null, action: { type: "mission", proposalId: p.id } } }));
  const gone = new Set(hidden.map((h) => h.key));
  return out.filter((x) => !gone.has(x.item.key)).sort((a, b) => a.group - b.group || b.score - a.score || a.item.key.localeCompare(b.item.key)).slice(0, limit).map((x) => x.item);
}

/** Puts an item aside. It returns by itself if it is still true after that. */
export async function hideItem(workspaceId: string, userId: string, key: string, forDays: number) {
  await q(`INSERT INTO finder_hidden(workspace_id, key, until, hidden_by) VALUES ($1,$2,now() + make_interval(days => $3),$4) ON CONFLICT (workspace_id, key) DO UPDATE SET until=EXCLUDED.until, hidden_by=EXCLUDED.hidden_by`, [workspaceId, key, forDays, userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "finder.hide", entityType: "workspace", entityId: workspaceId, metadata: { key, days: forDays } });
}
