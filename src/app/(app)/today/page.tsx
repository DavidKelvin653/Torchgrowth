import Link from "next/link";
import { show } from "@/lib/minor";
import { requireWs } from "@/lib/page";
import { getPack } from "@/orders/packs";
import type { OrderRow } from "@/orders/orders";
import { today } from "@/orders/today";
import { atLeast } from "@/lib/roles";
import { q1 } from "@/lib/db";
import { preparedWork, workSettings } from "@/domain/prepared";
import { getSetup } from "@/sales/setup";
import { owed } from "@/payments/invoices";
import { Badge, Button, Empty, fmtDate, PageHeader } from "@/components/ui";
import { statusOf } from "../money/status";
import { dayText, STATUS } from "../orders/data";

import { ByItself, Prepared } from "./prepared";

export const metadata = { title: "Today" };
export default async function Today() {
  const { ws } = await requireWs(), [all, pack, work, settings, ai, sales] = await Promise.all([today(ws.id, ws.timezone), getPack(ws.id), preparedWork(ws.id), workSettings(ws.id), q1(`SELECT 1 FROM ai_providers WHERE workspace_id=$1 AND enabled LIMIT 1`, [ws.id]), getSetup(ws.id)]), n = all.count, g = all.groups;
  // A chat whose next step is ready is shown once, with that step.
  const ready = new Set(work.map((w) => w.threadId)), t = { ...all, chats: all.chats.filter((c) => !ready.has(c.id)) };
  const Row = ({ o, right, plain }: { o: OrderRow; right: string; plain?: boolean }) => <li><Link href={`/orders/${o.id}`} className="grid min-h-14 grid-cols-[1fr_auto] items-center gap-4 py-3 hover:bg-elevated/50 sm:px-2"><span className="min-w-0"><span className="block truncate font-medium">{o.customer ?? "Deleted customer"}{o.test && <Badge className="ml-2">{o.sample_name ? "Example" : "Practice"}</Badge>}</span><span className="block truncate text-sm text-muted">{o.items}</span>{!plain && short(o) && <span className="block text-sm text-warn">{short(o)}</span>}</span><span className="text-right text-sm tabular-nums">{right}</span></Link></li>;
  const short = (o: OrderRow) => (o.status === "confirmed" && Number(o.deposit) > Number(o.received) ? `Deposit missing: ${show(Number(o.deposit) - Number(o.received), o.currency)}` : "");
  const when = (o: OrderRow) => `${o.ready_by === t.day ? "Today" : dayText(o.ready_by!)}, ${(o.step ?? STATUS[o.status]).toLowerCase()}`;
  const Part = ({ title, rows, right, plain }: { title: string; rows: OrderRow[]; right: (o: OrderRow) => string; plain?: boolean }) => (rows.length ? <section><h2 className="text-lg font-semibold">{title}</h2><ul className="mt-1 divide-y divide-line">{rows.slice(0, 20).map((o) => <Row key={o.id} o={o} right={right(o)} plain={plain} />)}</ul>{rows.length > 20 && <Link className="text-sm underline" href="/orders">See all {rows.length}</Link>}</section> : null);
  const nothing = !t.needs.length && !t.unpaid.length && !t.chats.length && !t.low.length && !Object.values(g).some((l) => l.length);
  return <>
    <PageHeader title="Today" subtitle={new Date(`${t.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })} action={<Button asChild variant="primary"><Link href="/orders/new">New order</Link></Button>} />
    {work.length > 0 && <section className="mt-6 max-w-2xl border-b border-line pb-4"><h2 className="text-lg font-semibold">Ready for your yes</h2><Prepared key={work.map((w) => w.id).join()} work={work} manage={atLeast(ws.role, "manager")} /></section>}
    <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 border-b border-line pb-6 sm:grid-cols-4">{([["Chats waiting", n.chats], [n.late ? `In the making, ${n.late} late` : "In the making", n.making], ["Ready to hand over", n.ready], ["Still to collect", t.owed.map((o) => show(o.amount, o.currency)).join(" and ") || "Nothing"]] as const).map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="mt-1 break-words text-2xl font-semibold tabular-nums">{v}</dd></div>)}</dl>
    {nothing && work.length > 0 ? null : nothing ? <div className="mt-8"><Empty title="Nothing is waiting for you">New chats and orders show up here.</Empty></div> : <div className="mt-8 grid gap-10">
      {t.needs.length > 0 && <section><h2 className="text-lg font-semibold">Needs you</h2><ul className="mt-1 divide-y divide-line">{t.needs.map((x) => <li key={x.title}><Link href={x.href} className="block py-3 hover:bg-elevated/50 sm:px-2"><span className="block font-medium">{x.title}</span><span className="block truncate text-sm text-muted">{x.detail}</span></Link></li>)}</ul></section>}
      <Part title="Late" rows={g.late} right={(o) => `Promised ${dayText(o.ready_by!)}`} />
      <Part title="Due in the next 3 days" rows={g.soon} right={when} />
      {t.chats.length > 0 && <section><h2 className="text-lg font-semibold">Chats waiting for an answer</h2><ul className="mt-1 divide-y divide-line">{t.chats.slice(0, 20).map((c) => <li key={c.id}><Link href={`/messaging?tab=inbox&t=${c.id}`} className="grid min-h-14 grid-cols-[1fr_auto] items-center gap-4 py-3 hover:bg-elevated/50 sm:px-2"><span className="min-w-0"><span className="block truncate font-medium">{c.name}{c.practice && <Badge className="ml-2">Practice</Badge>}</span><span className="block truncate text-sm text-muted">{c.last}</span></span><span className="text-sm text-muted">{fmtDate(c.since, ws.timezone)}</span></Link></li>)}</ul></section>}
      {t.unpaid.length > 0 && <section><h2 className="text-lg font-semibold">Unpaid invoices</h2><ul className="mt-1 divide-y divide-line">{t.unpaid.slice(0, 20).map((i) => { const st = statusOf(i, i.days_late); return <li key={i.id}><Link href={`/money/${i.id}`} className="grid min-h-14 grid-cols-[1fr_auto] items-center gap-4 py-3 hover:bg-elevated/50 sm:px-2"><span className="min-w-0"><span className="block truncate font-medium">{i.customer ?? "Deleted customer"}{i.test && <Badge className="ml-2">Test</Badge>}</span><span className="block text-sm text-muted">{i.number}</span></span><span className="text-right text-sm tabular-nums"><span className="block">{show(owed(i), i.currency)}</span><span className={`block ${st.tone === "bad" ? "text-warn" : "text-muted"}`}>{st.label}</span></span></Link></li>; })}</ul>{t.unpaid.length > 20 && <Link className="text-sm underline" href="/money">See all {t.unpaid.length}</Link>}</section>}
      <Part title="Waiting for a deposit" plain rows={g.deposit} right={(o) => `${show(Number(o.deposit) - Number(o.received), o.currency)} missing`} />
      <Part title="Ready to hand over" rows={g.ready} right={(o) => (o.sent_out_at ? "On its way" : Number(o.owed) > 0 ? `${show(o.owed, o.currency)} to pay` : "Paid")} />
      <Part title="Not confirmed by the customer" rows={g.answer} right={(o) => show(o.total, o.currency)} />
      {t.low.length > 0 && <section><h2 className="text-lg font-semibold">Buy again soon</h2><ul className="mt-1 divide-y divide-line">{t.low.slice(0, 5).map((l) => <li key={l.id}><Link href={`/stock/${l.id}`} className="grid min-h-12 grid-cols-[1fr_auto] items-center gap-4 py-2 hover:bg-elevated/50 sm:px-2"><span className="truncate">{l.what}</span><span className="text-sm tabular-nums">{l.free > 0 ? `${l.free} left` : "Sold out"}</span></Link></li>)}</ul></section>}
    </div>}
    {ws.role === "owner" && <ByItself readAi={settings.read_ai} followUp={settings.follow_up} bookRemind={settings.book_remind} bookings={Boolean(sales?.bookings)} ai={Boolean(ai)} />}
    <p className="mt-10 text-sm"><Link className="text-muted underline" href="/orders/fashion">{pack ? "Fashion pack settings" : "Do you sew or sell clothes? Add the fashion pack"}</Link></p>
  </>;
}
