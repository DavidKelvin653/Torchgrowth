import Link from "next/link";
import { q } from "@/lib/db";
import { show } from "@/lib/minor";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { label, lastCount, listVariants, reorderList, salesReport } from "@/orders/stock";
import { Badge, cn, Empty, fmtDate, PageHeader } from "@/components/ui";
import { AddItem, Count } from "./ui";

export const metadata = { title: "Stock" };
const VIEWS = [["items", "Items"], ["count", "Count stock"], ["sales", "What sells"]] as const;
export default async function Stock({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { ws } = await requireWs(), v = (await searchParams).view, view = v === "count" || v === "sales" ? v : "items", manage = atLeast(ws.role, "manager"), items = await listVariants(ws.id);
  return <>
    <PageHeader title="Stock" subtitle="What you have, what is promised and what sells" />
    <nav aria-label="Stock views" className="mt-6 flex gap-1 overflow-x-auto border-b border-line">{VIEWS.map(([k, l]) => <Link key={k} href={`/stock?view=${k}`} aria-current={view === k ? "page" : undefined} className={cn("whitespace-nowrap border-b-2 px-3 py-3 text-sm", view === k ? "border-ember font-medium" : "border-transparent text-muted")}>{l}</Link>)}</nav>
    {view === "count" ? items.length ? <Count items={items.map((i) => ({ id: i.id, label: label(i.product, i.name), onHand: i.on_hand }))} /> : <div className="mt-6"><Empty title="Nothing to count yet" /></div> : view === "sales" ? <Sales ws={ws} manage={manage} /> : <Items ws={ws} items={items} manage={manage} />}
  </>;
}
async function Items({ ws, items, manage }: { ws: { id: string; timezone: string }; items: Awaited<ReturnType<typeof listVariants>>; manage: boolean }) {
  const [soon, count, products] = await Promise.all([reorderList(ws.id), lastCount(ws.id), q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name LIMIT 300`, [ws.id])]);
  return <>
    {soon.length > 0 && <section className="mt-8"><h2 className="text-xl font-semibold">Buy more soon</h2><ul className="mt-2 divide-y divide-line">{soon.slice(0, 12).map((r) => <li key={r.id} className="py-3"><Link className="font-medium hover:underline" href={`/stock/${r.id}`}>{r.what}</Link><p className="text-sm text-muted">{r.free < 0 ? `${-r.free} more promised than you have` : r.free === 0 ? "Sold out" : `${r.free} left`}{r.daysLeft !== null && r.free > 0 ? `, about ${r.daysLeft} days at this month's pace` : ""}{r.order ? `. ${r.order} more would cover 30 days` : ""}</p></li>)}</ul></section>}
    {items.length > 0 && <ul className="mt-8 divide-y divide-line">{items.map((i) => { const free = i.on_hand - i.reserved; return <li key={i.id}><Link href={`/stock/${i.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 py-3 hover:bg-elevated/50 sm:px-2"><span className="min-w-0 truncate font-medium">{label(i.product, i.name)}</span><span className="text-right">{free < 0 ? <Badge tone="bad">Count needed</Badge> : free === 0 ? <Badge tone="bad">Sold out</Badge> : i.low_at !== null && free <= i.low_at ? <Badge tone="warn">{free} left</Badge> : <span className="tabular-nums">{free} left</span>}</span><span className="text-sm text-muted">{i.price && i.currency ? show(i.price, i.currency) : "No price"}</span><span className="text-right text-sm text-muted">{i.reserved > 0 ? `${i.reserved} set aside` : ""}</span></Link></li>; })}</ul>}
    {count && count.total > 0 && <p className="mt-6 text-sm text-muted">{count.matched} of {count.total} items matched at their last count ({fmtDate(count.at, ws.timezone, false)}).</p>}
    {!items.length && <p className="mt-6 max-w-prose text-muted">Add what you sell and how many you have. Torch then sets items aside when a customer confirms, and stops the last one being sold twice.</p>}
    {manage ? <div className="mt-8"><AddItem products={products} start={!items.length} /></div> : !items.length && <p className="mt-2 text-sm text-muted">A manager adds items.</p>}
  </>;
}
async function Sales({ ws, manage }: { ws: { id: string }; manage: boolean }) {
  const r = await salesReport(ws.id), h = "text-xl font-semibold", li = "flex justify-between gap-4 py-3";
  if (!r.items.length && !r.slow.length) return <div className="mt-6"><Empty title="No paid orders in the last 30 days">Orders and counter sales appear here once they are paid.</Empty></div>;
  return <div className="mt-8 grid gap-10 lg:grid-cols-2">
    <section><h2 className={h}>Best sellers, last 30 days</h2><ul className="mt-2 divide-y divide-line">{r.items.map((x) => <li key={x.name + x.currency} className={li}><span className="min-w-0 break-words">{x.name}<span className="block text-sm text-muted">{x.units} sold</span></span><span className="tabular-nums">{show(x.sales, x.currency)}</span></li>)}</ul></section>
    <section><h2 className={h}>Sales by person</h2><ul className="mt-2 divide-y divide-line">{r.staff.map((x) => <li key={x.who + x.currency} className={li}><span className="min-w-0 break-words">{x.who}<span className="block text-sm text-muted">{x.orders} order{x.orders === 1 ? "" : "s"}</span></span><span className="tabular-nums">{show(x.sales, x.currency)}</span></li>)}</ul></section>
    {manage && <section><h2 className={h}>Estimated profit on goods</h2>{r.profit.map((x) => { const whole = Number(x.sales), known = Number(x.known); return <div key={x.currency} className="mt-2"><p className="text-3xl font-semibold tabular-nums">{known ? show(known - Number(x.cost), x.currency) : "Not known yet"}</p><p className="mt-1 text-sm text-muted">{known ? `Sales of ${show(known, x.currency)} minus what the goods cost you. Rent, delivery and other expenses are not taken off.` : "Add what each item costs you in Stock."}{known && known < whole ? ` ${show(whole - known, x.currency)} of sales is left out because the cost is not known.` : ""}</p></div>; })}</section>}
    {r.slow.length > 0 && <section><h2 className={h}>Not selling</h2><ul className="mt-2 divide-y divide-line">{r.slow.map((x) => <li key={x.id} className={li}><Link className="min-w-0 break-words hover:underline" href={`/stock/${x.id}`}>{label(x.product, x.name)}<span className="block text-sm text-muted">No sale for {x.days} days</span></Link><span className="tabular-nums">{x.on_hand} in stock</span></li>)}</ul></section>}
  </div>;
}
