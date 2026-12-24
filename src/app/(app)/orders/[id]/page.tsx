import Link from "next/link";
import { notFound } from "next/navigation";
import { plain, show } from "@/lib/minor";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { getOrder } from "@/orders/orders";
import { getDoc, publicUrl } from "@/payments/invoices";
import { shareText } from "@/payments/reminders";
import { Badge, fmtDate, PageHeader } from "@/components/ui";
import { picksOf, STATUS, TONE } from "../data";
import { OrderActions, OrderForm } from "../ui";

export const metadata = { title: "Order" };
const txt = (n: number) => (n ? plain(n).replace(/\.00$/, "") : "");
export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const { ws } = await requireWs(), { id } = await params, edits = atLeast(ws.role, "editor");
  const r = /^[0-9a-f-]{36}$/.test(id) ? await getOrder(ws.id, id).catch(() => null) : null;
  if (!r) notFound();
  const { order: o, items } = r, d = await getDoc(ws.id, o.quote_id ?? o.invoice_id!), i = d.invoice, c = d.versions[0]!.content, m = (n: number | string) => show(n, o.currency), row = "flex justify-between gap-4 py-1";
  if ((await searchParams).edit && o.status === "new" && edits) return <><PageHeader title={`Edit ${o.number}`} subtitle={i.sent_version ? "Send the summary again after you save, so the customer confirms the new one." : undefined} /><OrderForm picks={await picksOf(ws.id)} contacts={[]} contactId={o.contact_id} threadId={o.thread_id}
    edit={{ id: o.id, currency: o.currency, items: items.map((x) => ({ variantId: x.variant_id ?? "", name: x.name, quantity: String(x.quantity), price: plain(x.unit_price).replace(/\.00$/, "") })), discount: txt(c.discount), delivery: txt(c.delivery), deposit: txt(c.deposit), address: o.address ?? "", note: c.note ?? "" }} /></>;
  const steps = ([["Made", o.created_at], ["Confirmed", o.confirmed_at], ["Paid", o.paid_at], ["Ready", o.ready_at], ["Delivered", o.delivered_at], ["Cancelled", o.cancelled_at]] as const).filter(([, at]) => at);
  return <>
    <p className="mb-2 text-sm"><Link className="text-muted underline" href="/orders">Orders</Link></p>
    <PageHeader title={o.number} subtitle={o.customer ?? (o.walk_in ? "Counter sale" : "Deleted customer")} action={<span>{o.test && <Badge className="mr-1">Practice</Badge>}<Badge tone={TONE[o.status]}>{STATUS[o.status]}</Badge></span>} />
    {o.status === "new" && i.sent_version !== null && i.sent_version !== i.current_version && <p className="mt-4 rounded-[10px] border border-warn/40 bg-warn/10 px-3 py-2 text-sm">You changed this order after sending the summary. Send it again before the customer confirms.</p>}
    <div className="mt-6 grid gap-10 lg:grid-cols-[1fr_18rem]"><div>
      <ul className="divide-y divide-line">{items.map((x, n) => <li key={n} className="flex justify-between gap-4 py-3"><span className="min-w-0 break-words">{x.variant_id ? <Link className="hover:underline" href={`/stock/${x.variant_id}`}>{x.name}</Link> : x.name}{x.quantity > 1 && <span className="block text-sm text-muted">{x.quantity} × {m(x.unit_price)}</span>}</span><span className="tabular-nums">{m(x.quantity * Number(x.unit_price))}</span></li>)}</ul>
      <div className="border-t border-line pt-3 tabular-nums">{c.discount > 0 && <p className={row}><span>Discount</span><span>−{m(c.discount)}</span></p>}{c.delivery > 0 && <p className={row}><span>Delivery</span><span>{m(c.delivery)}</span></p>}<p className={`${row} font-semibold`}><span>Total</span><span>{m(o.total)}</span></p>{o.invoice_id && Number(o.owed) > 0 && o.status !== "cancelled" && <p className={row}><span>Still to pay</span><span>{m(o.owed)}</span></p>}</div>
      {o.address && <section className="mt-8"><h2 className="font-semibold">Deliver to</h2><p className="mt-1 whitespace-pre-line">{o.address}</p></section>}
      {c.note && <section className="mt-8"><h2 className="font-semibold">Note</h2><p className="mt-1 whitespace-pre-line">{c.note}</p></section>}
      <section className="mt-8"><h2 className="font-semibold">Progress</h2><ul className="mt-1 grid gap-1 text-sm">{steps.map(([l, at]) => <li key={l}>{l} {fmtDate(at, ws.timezone)}</li>)}{o.seller && <li className="text-muted">{o.walk_in ? "Sold" : "Made"} by {o.seller}</li>}</ul>{o.thread_id && <Link className="mt-3 inline-flex min-h-9 items-center text-sm underline" href={`/messaging?tab=inbox&t=${o.thread_id}`}>Open the chat</Link>}</section>
    </div><OrderActions edits={edits} manage={atLeast(ws.role, "manager")} o={{ id: o.id, status: o.status, url: o.quote_id && i.sent_version ? publicUrl(i) : null, unsent: i.sent_version !== i.current_version, share: shareText(i, ws.name, i.customer), phone: o.phone, invoiceId: o.invoice_id, owed: o.invoice_id ? Number(o.owed) : 0, currency: o.currency }} /></div>
  </>;
}
