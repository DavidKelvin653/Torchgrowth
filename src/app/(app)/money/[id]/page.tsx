import Link from "next/link";
import { DateTime } from "luxon";
import { notFound } from "next/navigation";
import { show } from "@/lib/minor";
import { q, q1 } from "@/lib/db";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { getDoc, isOpen, owed, publicUrl, type ContentT } from "@/payments/invoices";
import { listAccounts, paymentsOf } from "@/payments/payments";
import { getSettings } from "@/payments/records";
import { schedule, stepsOf } from "@/lib/instalments";
import { listSellers, listTeams, saleOf } from "@/payments/commission";
import { SoldBy } from "../commission-ui";
import { shareText } from "@/payments/reminders";
import { Badge, fmtDate, PageHeader } from "@/components/ui";
import { statusOf } from "../status";
import { Actions, PaymentRow } from "./actions";
import { DocForm } from "./form";

export const metadata = { title: "Invoice" };
const UUID = /^[0-9a-f-]{36}$/;
const products = (ws: string) => q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 ORDER BY name LIMIT 200`, [ws]);
const contacts = (ws: string) => q<{ id: string; label: string }>(`SELECT id, COALESCE(name, company, phone, email, 'No name') || COALESCE(' (' || COALESCE(phone, email) || ')', '') label FROM contacts WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT 500`, [ws]);

export default async function Doc({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ c?: string; from?: string; edit?: string }> }) {
  const { ws } = await requireWs(), { id } = await params, sp = await searchParams, edits = atLeast(ws.role, "editor"), manage = atLeast(ws.role, "manager");
  if (id === "new") {
    const [type, sid] = (sp.from ?? "").split(":"), source = ["thread", "order", "deal"].includes(type ?? "") && UUID.test(sid ?? "") ? { type: type as "thread", id: sid! } : null;
    const accounts = await listAccounts(ws.id);
    return <><PageHeader title="New invoice" /><DocForm products={await products(ws.id)} contacts={await contacts(ws.id)} contactId={sp.c && UUID.test(sp.c) ? sp.c : null} source={source} testOnly={accounts.some((a) => a.mode === "test") && !accounts.some((a) => a.mode === "live")} /></>;
  }
  if (!UUID.test(id)) notFound();
  const doc = await getDoc(ws.id, id).catch(() => null);
  if (!doc) notFound();
  const i = doc.invoice, cur = doc.versions[0]!, c: ContentT = cur.content, draftChange = i.sent_version !== null && i.sent_version !== i.current_version, name = i.kind === "quote" ? "quote" : "invoice";
  const order = await q1<{ id: string; number: string; walk_in: boolean }>(`SELECT id, number, walk_in FROM open_orders WHERE workspace_id=$1 AND (quote_id=$2 OR invoice_id=$2)`, [ws.id, i.id]);
  const canEdit = edits && !order && !["cancelled", "refunded", "paid", "accepted", "declined"].includes(i.status);
  if (sp.edit && canEdit) return <><PageHeader title={`Edit ${i.number}`} subtitle={i.sent_version ? "The customer keeps seeing the version you sent until you send this one." : undefined} /><DocForm products={await products(ws.id)} contacts={[]} contactId={i.contact_id} source={null} testOnly={false} doc={{ id: i.id, content: c, currency: i.currency }} /></>;
  const [accounts, settings] = await Promise.all([listAccounts(ws.id), getSettings(ws.id)]), payable = Boolean(settings.pay_details) || accounts.some((a) => a.status === "connected" && a.mode === (doc.invoice.test ? "test" : "live"));
  const [pays, late, made, reminders] = await Promise.all([paymentsOf(ws.id, i.id), q1<{ d: number | null }>(`SELECT ((now() AT TIME ZONE $2)::date - due_on) d FROM invoices WHERE id=$1 AND status IN ('sent','part_paid') AND kind='invoice'`, [i.id, ws.timezone]), q1<{ id: string }>(`SELECT id FROM invoices WHERE source_type='quote' AND source_id=$1`, [i.id]),
    q<{ d: string; status: string; reason: string | null; sent: string | null; simulated: boolean | null }>(`SELECT to_char(r.for_date,'YYYY-MM-DD') d, r.status, COALESCE(r.reason, o.reason) reason, o.status sent, o.simulated FROM invoice_reminders r LEFT JOIN outbound_messages o ON o.id=r.outbound_id WHERE r.invoice_id=$1 ORDER BY r.for_date DESC LIMIT 10`, [i.id])]);
  const st = statusOf(i, late?.d ?? null), m = (n: number | string) => show(n, i.currency), open = isOpen(i.status), row = "flex justify-between gap-4 py-1", parts = schedule(stepsOf(c), c.deposit, Number(i.received), open ? DateTime.now().setZone(ws.timezone).toISODate()! : "");
  const sellers = manage && !i.test && !["cancelled", "declined"].includes(i.status) ? await listSellers(ws.id) : [], sale = sellers.length ? await saleOf(ws.id, i) : null, shareTeams = sellers.length > 1 ? await listTeams(ws.id) : [];
  return (
    <>
      <p className="mb-2 text-sm"><Link className="text-muted underline" href="/money">Money</Link></p>
      <PageHeader title={`${i.kind === "quote" ? "Quote" : "Invoice"} ${i.number}`} subtitle={[i.customer ?? (order?.walk_in ? "Counter sale" : "Deleted customer"), i.due_on && i.kind === "invoice" ? `${parts.length ? "next part " : ""}due ${fmtDate(`${i.due_on}T12:00:00Z`, "UTC", false)}` : null].filter(Boolean).join(", ")} action={<span>{i.test && <Badge className="mr-1">Test</Badge>}<Badge tone={st.tone}>{st.label}</Badge></span>} />
      {order && <p className="mt-4 text-sm">Part of <Link className="underline" href={`/orders/${order.id}`}>order {order.number}</Link>. Change the items there.</p>}
      {draftChange && <p className="mt-4 rounded-[10px] border border-warn/40 bg-warn/10 px-3 py-2 text-sm">You changed this {name} after sending it. The customer still sees the old version until you send it again.</p>}
      {i.kind === "invoice" && !payable && (open || i.status === "draft") && <p className="mt-4 text-sm text-warn">The customer sees no way to pay yet. <Link className="underline" href="/money?view=settings">Connect Paystack or add your bank details</Link></p>}
      <div className="mt-6 grid gap-10 lg:grid-cols-[1fr_18rem]">
        <div><table className="w-full text-left"><thead className="text-sm text-muted"><tr><th className="pb-2 font-normal">Item</th><th className="pb-2 text-right font-normal">Amount</th></tr></thead><tbody>{c.items.map((x, n) => <tr key={n} className="border-t border-line align-top"><td className="break-words py-3 pr-4">{x.name}{x.quantity > 1 && <span className="block text-sm text-muted">{x.quantity} × {m(x.unitPrice)}</span>}</td><td className="whitespace-nowrap py-3 text-right tabular-nums">{m(x.quantity * x.unitPrice)}</td></tr>)}</tbody></table>
          <div className="border-t border-line pt-3 tabular-nums">{c.discount > 0 && <p className={row}><span>Discount</span><span>−{m(c.discount)}</span></p>}{Number(cur.tax) > 0 && <p className={row}><span>Tax ({c.taxRate / 100}%)</span><span>{m(cur.tax)}</span></p>}{c.delivery > 0 && <p className={row}><span>Delivery</span><span>{m(c.delivery)}</span></p>}<p className={`${row} font-semibold`}><span>Total</span><span>{m(cur.total)}</span></p>{c.deposit > 0 && !parts.length && <p className={row}><span>Deposit asked first</span><span>{m(c.deposit)}</span></p>}{Number(i.received) > 0 && <p className={row}><span>Received</span><span>{m(i.received)}</span></p>}{Number(i.refunded) > 0 && <p className={row}><span>Refunded</span><span>{m(i.refunded)}</span></p>}{open && <p className={`${row} font-semibold`}><span>Still owed</span><span>{m(owed(i))}</span></p>}</div>
          {parts.length > 0 && <section className="mt-8"><h2 className="text-xl font-semibold">Paid in parts</h2><ul className="mt-2 divide-y divide-line">{parts.map((p) => <li key={p.on} className="flex justify-between gap-4 py-2.5"><span>{p.label}<span className={`block text-sm ${p.state === "late" ? "text-bad" : p.state === "paid" ? "text-ok" : "text-muted"}`}>{p.state === "paid" ? "Paid" : `${p.state === "late" ? "Late, was due" : "Due"} ${fmtDate(`${p.on}T12:00:00Z`, "UTC", false)}`}</span></span><span className="text-right tabular-nums">{m(p.amount)}{p.left > 0 && p.left < p.amount && <span className="block text-sm text-muted">{m(p.left)} left</span>}</span></li>)}</ul>{i.kind === "invoice" && open && !settings.reminders_on && <p className="mt-2 text-sm text-muted">Torch can remind the customer of each part by itself. <Link className="underline" href="/money?view=settings">Switch on reminders</Link></p>}</section>}
          {c.note && <p className="mt-4 whitespace-pre-line text-muted">{c.note}</p>}
          {i.kind === "invoice" && pays.length > 0 && <section className="mt-10"><h2 className="text-xl font-semibold">Payments</h2><ul className="divide-y divide-line">{pays.map((p) => <PaymentRow key={p.id} manage={manage} edits={edits} p={{ id: p.id, amount: m(p.status === "confirmed" || p.status === "review" ? p.amount : p.expected), refunded: Number(p.refunded) ? m(p.refunded) : null, status: p.status, source: p.source, by: p.recorded_name, reason: p.reason, test: p.mode === "test", when: fmtDate(p.paid_at ?? p.created_at, ws.timezone), receipt: p.status === "confirmed" ? `/receipt/${p.receipt_token}` : null }} />)}</ul></section>}
          {reminders.length > 0 && <section className="mt-10"><h2 className="text-xl font-semibold">Reminders</h2><ul className="mt-2 grid gap-1 text-sm">{reminders.map((r) => <li key={r.d}>{r.d}: {r.status === "not_sent" ? "not sent" : r.sent === "queued" ? "waiting to be sent" : (r.sent ?? "queued")}{r.simulated && r.status !== "not_sent" ? " (simulated, nobody received it)" : ""}{r.reason ? `. ${r.reason}` : ""}</li>)}</ul></section>}
          {sellers.length > 0 && <section className="mt-10"><h2 className="text-xl font-semibold">Commission</h2><SoldBy key={JSON.stringify(sale?.shares.map((x) => [x.seller_id, x.share_bp, x.terms.own]))} invoiceId={i.id} currency={i.currency} sellers={sellers.filter((s) => s.active || sale?.shares.some((x) => x.seller_id === s.id)).map((s) => ({ id: s.id, name: s.name }))} teams={shareTeams.map((t) => ({ id: t.id, name: t.name, members: t.members.map((m) => ({ sellerId: m.seller_id, shareBp: m.share_bp })) }))} value={sale ? sale.shares.map((x) => ({ sellerId: x.seller_id, shareBp: x.share_bp })) : null} own={sale?.shares[0]?.terms.own ?? null} note={sale && !sale.byPerson && sale.shares.length ? "Torch chose this from who handled the customer. Change it if it is wrong." : undefined} /></section>}
          {doc.versions.length > 1 && <section className="mt-10"><h2 className="text-xl font-semibold">Versions</h2><ul className="mt-2 grid gap-1 text-sm">{doc.versions.map((v) => <li key={v.version}>Version {v.version}: {m(v.total)}, {v.sent_at ? `sent ${fmtDate(v.sent_at, ws.timezone)}` : "not sent"}{v.version === i.sent_version ? " (the customer sees this one)" : ""}</li>)}</ul></section>}
        </div>
        <Actions doc={{ id: i.id, kind: i.kind, status: i.status, open, unsent: i.sent_version !== i.current_version, sent: i.sent_version !== null, disputed: Boolean(i.disputed_at), owed: owed(i), url: i.sent_version ? publicUrl(i) : null, share: shareText(i, ws.name, i.customer), phone: i.phone, hasMoney: Number(i.received) > Number(i.refunded), invoiceId: made?.id ?? null, currency: i.currency }} canEdit={canEdit} manage={manage} edits={edits} />
      </div>
    </>
  );
}
