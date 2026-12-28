import { notFound } from "next/navigation";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { show } from "@/lib/minor";
import { isOpen, nextAmount, owed, publicDoc } from "@/payments/invoices";
import { checkInvoice } from "@/payments/payments";
import { schedule } from "@/lib/instalments";
import { current } from "@/domain/privacy";
import { Act } from "./act";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Invoice" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const, manifest: null, other: { "torch-public": "1" } };
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** What the customer sees. Coming back from Paystack proves nothing, so Paystack is asked before the status is shown. */
export default async function InvoicePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ reference?: string; trxref?: string }> }) {
  const { token } = await params, sp = await searchParams, back = Boolean(sp.reference ?? sp.trxref);
  let d = await publicDoc(token);
  if (!d) notFound();
  let clear = true;
  if (back && isOpen(d.status) && (await rateLimit(`invoice-check:${sha256Hex(token).slice(0, 24)}`, 60, 3600))) { clear = await checkInvoice(d.id); d = (await publicDoc(token))!; }
  const c = d.content, m = (n: number | string) => show(n, d.currency), left = owed(d), due = nextAmount(d, d.today), quote = d.kind === "quote", open = isOpen(d.status);
  const status = quote ? (d.order_number ? { accepted: "You confirmed this order", declined: "You said no to this order", cancelled: "This order was cancelled" } : { accepted: "You accepted this quote", declined: "You declined this quote", cancelled: "This quote was withdrawn" })[d.status as "accepted"] : { paid: "Paid", part_paid: `${m(d.received)} paid, ${m(left)} left`, cancelled: "This invoice was cancelled. Please do not pay it.", refunded: "Refunded" }[d.status as "paid"];
  const row = "flex justify-between gap-4 py-1", parts = d.plan.length && (quote || open || d.status === "paid") ? schedule(d.plan, c.deposit, quote ? 0 : Number(d.received), quote ? "" : d.today) : [];
  return (
    <main className="min-h-dvh bg-[#f5f4f1] px-4 py-8 text-[#17181b] sm:py-14"><article className="mx-auto max-w-xl rounded-2xl bg-[#fff] p-6 sm:p-9">
      {d.test && <p className="mb-6 rounded-lg bg-[#fdf0cf] px-3 py-2 text-sm">This is a test. No real money is taken.</p>}
      <header><p className="text-lg font-semibold">{d.brand}</p><h1 className="mt-6 text-3xl font-semibold tracking-tight tabular-nums">{m(quote ? d.total : open ? left : d.total)}</h1><p className="mt-1 text-[#5b5e66]">{quote && d.order_number ? `Order ${d.order_number}` : `${quote ? "Quote" : "Invoice"} ${d.number}`}{d.customer ? ` for ${d.customer}` : ""}{open && !quote && d.due_on && !parts.length ? `, due ${day(d.due_on)}` : ""}</p>
        {status && <p role="status" className={`mt-4 font-medium ${d.status === "paid" || d.status === "accepted" ? "text-[#1a7440]" : ""}`}>{status}</p>}
        {back && open && !clear && <p role="status" className="mt-4 text-sm">We could not check your payment just now. If you paid, it will show here shortly. Please do not pay twice.</p>}
        {back && open && clear && d.status === "sent" && <p role="status" className="mt-4 text-sm">Paystack has not confirmed a payment yet. If you made a transfer, wait a few minutes and reload this page.</p>}
      </header>
      <table className="mt-8 w-full text-left"><thead className="text-sm text-[#5b5e66]"><tr><th className="pb-2 font-normal">Item</th><th className="pb-2 text-right font-normal">Amount</th></tr></thead><tbody>{c.items.map((i, n) => <tr key={n} className="border-t border-[#e8e6e1] align-top"><td className="break-words py-3 pr-4">{i.name}{i.quantity > 1 && <span className="block text-sm text-[#5b5e66]">{i.quantity} × {m(i.unitPrice)}</span>}</td><td className="whitespace-nowrap py-3 text-right tabular-nums">{m(i.quantity * i.unitPrice)}</td></tr>)}</tbody></table>
      <div className="border-t border-[#e8e6e1] pt-3 tabular-nums">
        {c.discount > 0 && <p className={row}><span>Discount</span><span>−{m(c.discount)}</span></p>}{Number(d.tax) > 0 && <p className={row}><span>Tax ({c.taxRate / 100}%)</span><span>{m(d.tax)}</span></p>}{c.delivery > 0 && <p className={row}><span>Delivery</span><span>{m(c.delivery)}</span></p>}
        <p className={`${row} font-semibold`}><span>Total</span><span>{m(d.total)}</span></p>{!parts.length && (quote ? d.status === "sent" && c.deposit > 0 && c.deposit < Number(d.total) : open && due < left) && <p className={row}><span>Deposit to start</span><span>{m(quote ? c.deposit : due)}</span></p>}{Number(d.received) > 0 && <p className={row}><span>Paid</span><span>{m(d.received)}</span></p>}{Number(d.refunded) > 0 && <p className={row}><span>Refunded</span><span>{m(d.refunded)}</span></p>}
      </div>
      {parts.length > 0 && <section className="mt-8"><h2 className="font-semibold">{quote ? "How you would pay" : "Your payments"}</h2><ul className="mt-2 divide-y divide-[#e8e6e1]">{parts.map((p) => <li key={p.on} className="flex justify-between gap-4 py-2.5"><span>{p.label}<span className={`block text-sm ${p.state === "late" ? "text-[#a3271b]" : p.state === "paid" ? "text-[#1a7440]" : "text-[#5b5e66]"}`}>{p.state === "paid" ? "Paid" : p.state === "late" ? `Was due ${day(p.on)}` : day(p.on)}</span></span><span className="text-right tabular-nums">{m(p.amount)}{p.left > 0 && p.left < p.amount && <span className="block text-sm text-[#5b5e66]">{m(p.left)} left</span>}</span></li>)}</ul></section>}
      {c.note && <p className="mt-6 whitespace-pre-line text-[#3c3f46]">{c.note}</p>}
      {!quote && d.order_number && ["confirmed", "paid", "ready", "delivered"].includes(d.order_status ?? "") && <section className="mt-6 rounded-xl bg-[#f5f4f1] p-4"><h2 className="font-semibold">Your order {d.order_number}</h2><p className="mt-1">{d.order_status === "delivered" ? "Delivered" : d.order_status === "ready" ? (d.sent_out_at ? "On its way to you" : "Ready") : d.order_step ?? "We have your order"}</p>{d.ready_by && (d.order_status === "confirmed" || d.order_status === "paid") && <p className="mt-1 text-[#5b5e66]">Planned for {day(d.ready_by)}</p>}{d.order_status === "ready" && d.sent_out_at && d.courier && <p className="mt-1 break-words text-[#5b5e66]">Rider: {d.courier}</p>}</section>}
      {quote && d.order_number && d.ready_by && <p className="mt-6">Planned for <span className="font-medium">{day(d.ready_by)}</span></p>}
      {quote && d.address && <section className="mt-6"><h2 className="font-semibold">Deliver to</h2><p className="mt-1 whitespace-pre-line">{d.address}</p></section>}
      {quote && d.status === "sent" && <>{d.order_number && <p className="mt-6">Check the items, the total, the date and the address. Reply to {d.brand} if anything is wrong.</p>}<Act token={token} mode="quote" label="" needEmail={false} order={Boolean(d.order_number)} /></>}
      {quote && d.status === "accepted" && d.pay_token && <a className="mt-8 grid min-h-12 place-items-center rounded-xl bg-[#17181b] px-5 font-medium text-[#fff]" href={`/i/${d.pay_token}`}>See how to pay</a>}
      {!quote && open && d.can_pay && <Act token={token} mode="pay" label={`Pay ${m(due)}${due < left ? " now" : ""}`} needEmail={!d.has_email} whole={parts.length > 0 && due < left ? `Pay everything, ${m(left)}` : null} />}
      {!quote && open && d.pay_details && <section className="mt-8"><h2 className="font-semibold">Pay by bank transfer</h2><p className="mt-1 whitespace-pre-line">{d.pay_details}</p><p className="mt-2 text-sm text-[#5b5e66]">Write {d.number} as the reference. {d.brand} confirms transfers by hand.</p></section>}
      {(await current(d.workspace_id)) && <p className="mt-8 text-sm text-[#5b5e66]"><a className="inline-flex min-h-11 items-center underline" href={`/privacy/${d.workspace_id}`}>How {d.brand} handles your information</a></p>}
    </article></main>
  );
}
