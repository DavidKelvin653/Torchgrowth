import Link from "next/link";
import { show } from "@/lib/minor";
import { atLeast, type Role } from "@/lib/roles";
import { moneyFinder } from "@/domain/money-finder";
import { FOLLOW_UP, recovered } from "@/domain/recovery";
import { FinderRow } from "@/components/finder";
import { Empty, fmtDate } from "@/components/ui";

type Ws = { id: string; role: Role; timezone: string };
export async function FindMoney({ ws }: { ws: Ws }) {
  const items = await moneyFinder(ws.id), can = { act: atLeast(ws.role, "manager"), edit: atLeast(ws.role, "editor") };
  if (!items.length) return <div className="mt-6"><Empty title="Nothing to chase right now">Late invoices, unanswered quotes, waiting customers and unfinished orders appear here by themselves.</Empty></div>;
  return <section aria-label="Money Finder" className="mt-6"><p className="text-sm text-muted">Best first. Nothing goes out until you tap.</p>
    <ul className="mt-2 divide-y divide-line">{items.map((i) => <li key={i.key}><FinderRow item={i} can={can} /></li>)}</ul>
    <details className="mt-6 text-sm text-muted"><summary className="cursor-pointer font-medium text-fg">How the order is decided</summary><p className="mt-2 max-w-prose">Torch multiplies each amount by a fixed starting weight. Money already owed comes before quotes, then regulars, waiting chats and unfinished orders. Ideas without an amount come last. It is a simple rule, not a forecast. People who asked not to be contacted are never offered a message.</p></details></section>;
}
export async function PaidAfter({ ws }: { ws: Ws }) {
  const r = await recovered(ws.id);
  if (!r.rows.length) return <div className="mt-6"><Empty title="No payments after a follow-up yet">When a customer pays within seven days of a late-invoice reminder or a rescued chat, it appears here with the message and the payment.</Empty></div>;
  return <section aria-label="Paid after follow-up" className="mt-6">
    {r.totals.map((t) => <div key={t.currency} className="mb-3"><p className="text-3xl font-semibold tabular-nums">{show(t.total, t.currency)}</p><p className="text-sm text-muted">{t.payments} payment{t.payments === 1 ? "" : "s"}. {show(t.byPaystack, t.currency)} confirmed by Paystack, {show(t.byHand, t.currency)} recorded by your team.</p></div>)}
    <p className="max-w-prose text-sm text-muted">Payments within seven days after Torch sent a follow-up. Some of these customers may have paid anyway. Refunds are taken off.</p>
    <ul className="mt-4 divide-y divide-line">{r.rows.map((x) => <li key={x.payment_id} className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[1fr_auto]">
      <div className="min-w-0"><p className="font-medium">{x.customer ?? "Deleted customer"}, <Link className="underline" href={`/money/${x.invoice_id}`}>{x.number}</Link></p><p className="text-sm text-muted">{FOLLOW_UP[x.follow_up]}, sent {fmtDate(x.sent_at, ws.timezone)}{x.thread_id && <>. <Link className="underline" href={`/messaging?tab=inbox&t=${x.thread_id}`}>See the chat</Link></>}</p><p className="mt-1 max-w-prose break-words text-sm">“{x.message.slice(0, 240)}”</p></div>
      <p className="sm:text-right"><b className="text-lg font-semibold tabular-nums">{show(x.net, x.currency)}</b><span className="block text-sm text-muted">{x.source === "paystack" ? "Confirmed by Paystack" : `Recorded by ${x.recorded_name ?? "your team"}`}, {fmtDate(x.paid_at, ws.timezone)}</span></p></li>)}</ul></section>;
}
