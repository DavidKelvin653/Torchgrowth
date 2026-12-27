import Link from "next/link";
import { requireWs } from "@/lib/page";
import { isUuid } from "@/lib/workspace";
import { show } from "@/lib/minor";
import { myChat, myThreads } from "@/domain/mine";
import { PageHeader, fmtDate } from "@/components/ui";
import { MyActions, MyReply } from "./ui";

export const metadata = { title: "My customers" };
const say = (s: string) => s.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());
export default async function Mine({ searchParams }: { searchParams: Promise<{ t?: string; month?: string; slip?: string }> }) {
  const { ws, user } = await requireWs({ staff: true }), { t, month, slip } = await searchParams;
  const chat = isUuid(t) ? await myChat(ws.id, user.id, t).catch(() => null) : null;
  if (chat) {
    const { thread: h, messages, orders, invoices } = chat, open = h.channel === "email" || (h.last_inbound_at && Date.now() - +h.last_inbound_at < 24 * 3600_000);
    return <div className="max-w-3xl"><Link href="/mine" className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">All my customers</Link>
      <PageHeader title={h.name ?? h.phone ?? h.email ?? "Customer"} subtitle={[h.phone, h.email].filter(Boolean).join(", ")} /><div className="mt-4"><MyActions id={h.id} closed={h.status === "closed"} /></div>
      <ul className="mt-6 grid gap-2">{messages.map((m) => <li key={m.id} className={`max-w-[85%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 text-sm ${m.direction === "in" ? "bg-elevated" : "ml-auto bg-ember/15"}`}>
        {m.photo && <img src={`/api/messaging/media/${m.id}?ws=${ws.id}`} alt={`Photo of ${m.body}`} loading="lazy" className="mb-2 max-h-80 rounded-lg" />}{m.media_kind && m.media_state === "ready" && (m.media_kind === "image" ? <img src={`/api/messaging/media/${m.id}?ws=${ws.id}`} alt="Picture from the customer" className="mb-2 max-h-80 rounded-lg" /> : <audio controls preload="none" className="mb-2 w-full" src={`/api/messaging/media/${m.id}?ws=${ws.id}`} />)}
        {m.transcript ?? m.body}<span className="mt-1 block text-xs text-muted">{fmtDate(m.at, ws.timezone)}{m.direction === "out" && m.status && !["sent", "delivered", "read"].includes(m.status) ? `, ${m.status === "queued" ? "waiting to be sent" : `not sent: ${m.reason ?? m.status}`}` : ""}</span></li>)}</ul>
      {open ? <MyReply key={h.id} id={h.id} /> : <p className="mt-4 text-sm text-warn">This customer last wrote more than 24 hours ago, so WhatsApp does not allow a reply now.</p>}
      {orders.length > 0 && <section className="mt-10"><h2 className="text-lg font-semibold">Orders</h2><ul className="mt-2 divide-y divide-line">{orders.map((o) => <li key={o.number} className="flex justify-between gap-3 py-3"><span>{o.number}</span><span className="text-muted">{o.step ?? say(o.status)}{o.ready_by ? `, promised for ${o.ready_by}` : ""}</span></li>)}</ul></section>}
      {invoices.length > 0 && <section className="mt-10"><h2 className="text-lg font-semibold">Invoices</h2><ul className="mt-2 divide-y divide-line">{invoices.map((i) => <li key={i.number} className="flex flex-wrap justify-between gap-x-3 py-3"><a className="underline underline-offset-2" href={i.url} target="_blank" rel="noreferrer">{i.number}</a><span className="tabular-nums">{show(i.total, i.currency)}<span className="text-muted">, {say(i.status).toLowerCase()}</span></span></li>)}</ul></section>}</div>;
  }
  const { MyCommission } = await import("../money/commission"), { MyPay } = await import("../money/payroll"), list = await myThreads(ws.id, user.id);
  return <div className="max-w-3xl"><PageHeader title="My customers" subtitle={`Chats that ${ws.name} gave to you`} />
    {list.length ? <ul className="mt-6 divide-y divide-line">{list.map((x) => <li key={x.id}><Link href={`/mine?t=${x.id}`} className="block min-h-16 py-3 hover:bg-elevated/50 sm:px-2"><span className="flex justify-between gap-3"><b className="min-w-0 truncate font-medium">{x.name ?? x.phone ?? x.email}</b>{x.status === "closed" ? <span className="text-sm text-muted">Done</span> : x.waiting_since && <span className="shrink-0 text-sm text-warn">Waiting since {fmtDate(x.waiting_since, ws.timezone)}</span>}</span><span className="block truncate text-sm text-muted">{x.last}</span></Link></li>)}</ul> : <p className="mt-6 text-muted">No customers yet. When a manager gives you a chat, it appears here.</p>}<div className="mt-10"><MyCommission ws={ws} userId={user.id} quiet month={month} /><MyPay ws={ws} userId={user.id} quiet slip={slip} /></div></div>;
}
