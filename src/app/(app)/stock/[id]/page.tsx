import Link from "next/link";
import { notFound } from "next/navigation";
import { plain, show } from "@/lib/minor";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { getVariant, label } from "@/orders/stock";
import { fmtDate, PageHeader } from "@/components/ui";
import { ItemActions } from "../ui";

export const metadata = { title: "Stock item" };
const KIND = { opening: "First count", received: "New stock", count: "Counted", removed: "Taken out", reserved: "Set aside", released: "No longer set aside", sold: "Sold", returned: "Back in stock" } as const;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0"), txt = (n: string | null) => (n === null ? "" : plain(n).replace(/\.00$/, ""));
export default async function Item({ params }: { params: Promise<{ id: string }> }) {
  const { ws } = await requireWs(), { id } = await params, manage = atLeast(ws.role, "manager");
  const r = /^[0-9a-f-]{36}$/.test(id) ? await getVariant(ws.id, id).catch(() => null) : null;
  if (!r) notFound();
  const { variant: v, history } = r;
  return <>
    <p className="mb-2 text-sm"><Link className="text-muted underline" href="/stock">Stock</Link></p>
    <PageHeader title={label(v.product, v.name)} subtitle={v.price && v.currency ? show(v.price, v.currency) : "No price saved"} />
    <div className="mt-6 grid gap-10 lg:grid-cols-[1fr_18rem]"><div>
      <dl className="flex flex-wrap gap-x-10 gap-y-4">{[["Can be sold", v.on_hand - v.reserved], ["In the shop", v.on_hand], ["Set aside", v.reserved]].map(([k, n]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="text-3xl font-semibold tabular-nums">{n}</dd></div>)}</dl>
      <h2 className="mt-10 text-xl font-semibold">History</h2><ul className="mt-2 divide-y divide-line">{history.map((h) => <li key={h.id} className="grid grid-cols-[1fr_auto] gap-x-4 py-3"><span>{KIND[h.kind]}{h.number && h.order_id ? <> for <Link className="underline" href={`/orders/${h.order_id}`}>{h.number}</Link></> : null}{h.reason ? `. ${h.reason}` : ""}</span><span className="text-right tabular-nums">{h.kind === "reserved" || h.kind === "released" ? `${Math.abs(h.reserve_change)}` : signed(h.change)}</span><span className="text-sm text-muted">{h.who}, {fmtDate(h.at, ws.timezone)}</span><span className="text-right text-sm text-muted">{h.on_hand} in the shop</span></li>)}</ul>
    </div><ItemActions manage={manage} edits={atLeast(ws.role, "editor")} v={{ id: v.id, name: v.name, price: txt(v.own_price), cost: manage ? txt(v.cost) : "", lowAt: v.low_at === null ? "" : String(v.low_at) }} /></div>
  </>;
}
