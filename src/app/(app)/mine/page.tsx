import Link from "next/link";
import { requireWs } from "@/lib/page";
import { isUuid } from "@/lib/workspace";
import { show } from "@/lib/minor";
import { myChat, myThreads } from "@/domain/mine";
import { myMission, myMissions } from "@/joint/joint";
import { PageHeader, fmtDate } from "@/components/ui";
import { Idea, MyActions, MyReply } from "./ui";

export const metadata = { title: "My customers" };
const say = (s: string) => s.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());
export default async function Mine({ searchParams }: { searchParams: Promise<{ t?: string; month?: string; slip?: string; c?: string }> }) {
  const { ws, user } = await requireWs({ staff: true }), { t, month, slip, c } = await searchParams;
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
  const shared = isUuid(c) ? await myMission(ws.id, user.id, c).catch(() => null) : null;
  if (shared) return <div className="max-w-3xl"><Link href="/mine" className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">Back to my work</Link>
    <PageHeader title={shared.title} subtitle={`${shared.product}, until ${fmtDate(`${shared.to}T12:00:00Z`, ws.timezone, false)}`} />
    <p role="status" className={`mt-4 text-lg font-semibold ${shared.mayPromote ? "text-ok" : "text-warn"}`}>{shared.mayPromote ? "You may promote this now" : shared.over ? "This campaign is over" : "On hold. Do not promote it now."}</p>
    <dl className="mt-4 divide-y divide-line border-y border-line">{[["Price", shared.price], ["Page to share", shared.page && <a key="p" className="break-all text-ember" href={shared.page} target="_blank" rel="noreferrer">{shared.page}</a>], ["People who joined", shared.joined], ["Paid orders", shared.orders]].map(([k, v]) => v !== null && <div key={String(k)} className="flex flex-wrap justify-between gap-x-4 py-3"><dt className="text-muted">{k}</dt><dd className="min-w-0 font-medium tabular-nums">{v}</dd></div>)}</dl>
    {(shared.description || shared.facts.length > 0) && <section className="mt-8"><h2 className="text-lg font-semibold">What you can say</h2><p className="mt-1 text-sm text-muted">Only this was checked. Do not promise anything else.</p>{shared.description && <p className="mt-3">{shared.description}</p>}<ul className="mt-2 list-disc space-y-1 pl-5">{shared.facts.map((f) => <li key={f}>{f}</li>)}</ul></section>}
    <section className="mt-8"><h2 className="text-lg font-semibold">Your post ideas</h2>{!shared.over && <Idea id={shared.id} />}<ul className="mt-3 divide-y divide-line">{shared.ideas.map((i) => <li key={i.id} className="py-3"><p className="whitespace-pre-wrap break-words">{i.body}</p><p className="text-sm text-muted">{i.done ? "Seen" : "Waiting"}, {fmtDate(i.created_at, ws.timezone)}</p></li>)}</ul></section></div>;
  const campaigns = await myMissions(ws.id, user.id);
  const { MyCommission } = await import("../money/commission"), { MyPay } = await import("../money/payroll"), list = await myThreads(ws.id, user.id);
  return <div className="max-w-3xl"><PageHeader title="My customers" subtitle={`Chats that ${ws.name} gave to you`} />
    {campaigns.length > 0 && <section className="mt-6"><h2 className="text-lg font-semibold">Campaigns shared with you</h2><ul className="mt-2 divide-y divide-line border-y border-line">{campaigns.map((x) => <li key={x.id}><Link href={`/mine?c=${x.id}`} className="flex min-h-14 flex-col justify-center py-2 hover:bg-elevated/50 sm:px-2"><b className="truncate font-medium">{x.title}</b><span className="truncate text-sm text-muted">{x.product}</span></Link></li>)}</ul></section>}
    {list.length ? <ul className="mt-6 divide-y divide-line">{list.map((x) => <li key={x.id}><Link href={`/mine?t=${x.id}`} className="block min-h-16 py-3 hover:bg-elevated/50 sm:px-2"><span className="flex justify-between gap-3"><b className="min-w-0 truncate font-medium">{x.name ?? x.phone ?? x.email}</b>{x.status === "closed" ? <span className="text-sm text-muted">Done</span> : x.waiting_since && <span className="shrink-0 text-sm text-warn">Waiting since {fmtDate(x.waiting_since, ws.timezone)}</span>}</span><span className="block truncate text-sm text-muted">{x.last}</span></Link></li>)}</ul> : <p className="mt-6 text-muted">No customers yet. When a manager gives you a chat, it appears here.</p>}<div className="mt-10"><MyCommission ws={ws} userId={user.id} quiet month={month} /><MyPay ws={ws} userId={user.id} quiet slip={slip} /></div></div>;
}
