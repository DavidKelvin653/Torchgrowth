import Link from "next/link";
import { show } from "@/lib/minor";
import { requireWs } from "@/lib/page";
import { listOrders } from "@/orders/orders";
import { Badge, Button, cn, Empty, fmtDate, PageHeader } from "@/components/ui";
import { dayText, STATUS, TONE } from "./data";

export const metadata = { title: "Orders" };
const VIEWS = [["open", "Open"], ["done", "Delivered"], ["cancelled", "Cancelled"]] as const;
export default async function Orders({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { ws } = await requireWs(), v = (await searchParams).view, view = v === "done" || v === "cancelled" ? v : "open", rows = await listOrders(ws.id, view);
  return <>
    <PageHeader title="Orders" subtitle="From a customer's yes to delivery" action={<span className="flex flex-wrap gap-2"><Button asChild><Link href="/orders/sell">Sell at the counter</Link></Button><Button asChild variant="primary"><Link href="/orders/new">New order</Link></Button></span>} />
    <nav aria-label="Order views" className="mt-6 flex gap-1 overflow-x-auto border-b border-line">{VIEWS.map(([k, l]) => <Link key={k} href={`/orders?view=${k}`} aria-current={view === k ? "page" : undefined} className={cn("whitespace-nowrap border-b-2 px-3 py-3 text-sm", view === k ? "border-ember font-medium" : "border-transparent text-muted")}>{l}</Link>)}</nav>
    {rows.length ? <ul className="divide-y divide-line">{rows.map((o) => <li key={o.id}><Link href={`/orders/${o.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-4 hover:bg-elevated/50 sm:px-2"><span className="min-w-0 truncate font-medium">{o.customer ?? (o.walk_in ? "Counter sale" : "Deleted customer")}</span><span className="text-right font-medium tabular-nums">{show(o.total, o.currency)}</span>
      <span className="min-w-0 truncate text-sm text-muted">{o.items}</span><span className="text-right">{o.test && <Badge className="mr-1">{o.sample_name ? "Example" : "Practice"}</Badge>}<Badge tone={TONE[o.status]}>{o.step ?? (o.status === "ready" && o.sent_out_at ? "On its way" : STATUS[o.status])}</Badge></span><span className="col-span-2 text-sm text-muted">{o.number}, {o.ready_by && view === "open" ? `promised for ${dayText(o.ready_by)}` : fmtDate(o.created_at, ws.timezone)}</span></Link></li>)}</ul>
      : <div className="mt-6"><Empty title={view === "open" ? "No open orders" : view === "done" ? "Nothing delivered yet" : "No cancelled orders"}>{view === "open" ? "Make one here, or open a chat and choose Make an order." : null}</Empty></div>}
  </>;
}
