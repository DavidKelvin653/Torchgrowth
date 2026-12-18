import { ShoppingBag, Share2, TicketPercent } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { affiliateOverview, storePerformance } from "@/domain/commerce";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { AffiliateActions, CommissionActions, OrderForm, ProgramForm, PromotionActions, PromotionForm } from "./forms";

export const metadata = { title: "Store & Partners" };

export default async function Commerce() {
  const { ws } = await requireWs();
  const [perf, partners] = await Promise.all([storePerformance(ws.id, 30), affiliateOverview(ws.id)]);
  const orders = await q<{ id: string; external_ref: string; status: string; total: string; currency: string; promo_code: string | null; affiliate_code: string | null; source: string; occurred_at: Date; email: string | null }>(`SELECT o.id, o.external_ref, o.status, o.total::text, o.currency, o.promo_code, o.affiliate_code, o.source, o.occurred_at, c.email FROM commerce_orders o LEFT JOIN contacts c ON c.id=o.contact_id WHERE o.workspace_id=$1 ORDER BY o.occurred_at DESC LIMIT 20`, [ws.id]);
  const promos = await q<{ id: string; code: string; description: string; kind: string; value: string; currency: string | null; status: string; starts_at: Date; ends_at: Date; created_by: string }>(`SELECT id, code, description, kind, value::text, currency, status, starts_at, ends_at, created_by FROM promotions WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 30`, [ws.id]);
  const program = await q1<{ slug: string; terms: string; default_kind: string; default_rate: string; currency: string | null; cookie_days: number; published: boolean }>(`SELECT slug, terms, default_kind, default_rate::text, currency, cookie_days, published FROM affiliate_programs WHERE workspace_id=$1`, [ws.id]);
  const commissions = await q<{ id: string; amount: string; currency: string; status: string; basis: string; note: string | null; created_at: Date; name: string }>(`SELECT c.id, c.amount::text, c.currency, c.status, c.basis, c.note, c.created_at, a.name FROM commissions c JOIN affiliates a ON a.id=c.affiliate_id WHERE c.workspace_id=$1 ORDER BY c.created_at DESC LIMIT 30`, [ws.id]);
  return (
    <>
      <PageHeader title="Store & Partners" subtitle="Torch Commerce and Torch Affiliate. Torch does not run your checkout or move money: orders come from your store's signed webhook or your entries, promotions mirror codes you create in your shop, and commissions are a ledger you settle yourself." />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {perf.currencies.length ? perf.currencies.map((c) => <div key={c.currency} className="stat-tile p-4"><p className="text-sm">Revenue, 30 days</p><p className="text-2xl font-extrabold tabular-nums">{c.currency} {c.revenue.toLocaleString("en")}</p><p className="text-xs text-fg/75">{c.orders} orders · AOV {c.averageOrder ?? "—"} · {c.refunds} refunds</p></div>)
          : <div className="stat-tile col-span-2 p-4"><p className="text-sm">No orders in the last 30 days</p><p className="text-xs text-fg/75">{perf.source}</p></div>}
        <div className="stat-tile p-4"><p className="text-sm">Repeat customers</p><p className="text-2xl font-extrabold">{perf.repeatRate === null ? "—" : `${perf.repeatRate}%`}</p></div>
        <div className="stat-tile p-4"><p className="text-sm">Carts recovered</p><p className="text-2xl font-extrabold">{perf.carts.recovered}/{perf.carts.abandoned}</p><p className="text-xs text-fg/75">{perf.carts.recoveryRate === null ? "" : `${perf.carts.recoveryRate}%`}</p></div>
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card><CardTitle icon={<ShoppingBag size={20} />} title="Orders" subtitle="Your store can report orders and carts to the signed webhook below (same signature as conversions)." />
          <p className="mb-3 text-xs text-muted"><code>POST {env().APP_BASE_URL.replace(/\/$/, "")}/api/webhooks/commerce</code></p>
          {orders.length ? <ul className="mb-3 divide-y divide-line text-sm">{orders.map((o) => <li key={o.id} className="flex flex-wrap items-center gap-2 py-1.5"><b>{o.external_ref}</b><Badge tone={o.status === "paid" ? "ok" : "muted"}>{o.status}</Badge><span>{o.currency} {Number(o.total).toLocaleString("en")}</span><span className="text-xs text-muted">{o.email ?? "guest"} · {fmtDate(o.occurred_at, ws.timezone, false)}{o.promo_code ? ` · ${o.promo_code}` : ""}{o.affiliate_code ? ` · partner ${o.affiliate_code}` : ""}{o.source === "owner_entered" ? " · entered" : ""}</span></li>)}</ul> : <Empty title="No orders yet" />}
          <details className="text-sm"><summary className="cursor-pointer text-ember">Record an order by hand</summary><OrderForm /></details>
          {perf.topProducts.length > 0 && <p className="mt-3 text-sm">Top products: {perf.topProducts.map((t) => `${t.name} (${t.qty})`).join(", ")}</p>}
        </Card>
        <Card><CardTitle icon={<TicketPercent size={20} />} title="Promotions" subtitle="Create the same code in your shop; Torch tracks its use in orders." />
          {promos.length ? <ul className="mb-3 space-y-2 text-sm">{promos.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2"><b>{p.code}</b><Badge tone={p.status === "active" ? "ok" : "muted"}>{p.status}</Badge><span className="text-muted">{p.description} · {p.kind === "percent" ? `${Number(p.value)}%` : p.kind === "fixed" ? `${p.currency} ${Number(p.value)}` : "free shipping"} · {fmtDate(p.starts_at, ws.timezone, false)}–{fmtDate(p.ends_at, ws.timezone, false)}</span>
            <span className="text-xs text-muted">{perf.promotions.find((x) => x.code === p.code)?.orders ?? 0} orders</span><PromotionActions id={p.id} status={p.status} /></li>)}</ul> : <Empty title="No promotions" />}
          <details className="text-sm"><summary className="cursor-pointer text-ember">Draft a promotion</summary><PromotionForm /></details>
        </Card>
        <Card><CardTitle icon={<Share2 size={20} />} title="Partner programme" subtitle={program?.published ? `Public application page: /partners/${program.slug}` : "Set it up and publish the application page; people apply themselves."} /><ProgramForm current={program ? { slug: program.slug, terms: program.terms, defaultKind: program.default_kind, defaultRate: Number(program.default_rate), currency: program.currency, cookieDays: program.cookie_days, published: program.published } : null} /></Card>
        <Card><CardTitle title="Partners & commissions" subtitle="Commissions accrue from sales with a partner's code or referral link. Mark them paid after you pay the partner yourself." />
          {partners.length ? <ul className="mb-3 space-y-2 text-sm">{partners.map((a) => <li key={a.id} className="rounded-[12px] border border-line p-2.5"><p className="flex flex-wrap items-center gap-2"><b>{a.name}</b><Badge tone={a.status === "active" ? "ok" : a.status === "pending" ? "warn" : "muted"}>{a.status}</Badge><code>{a.code}</code><span className="text-xs text-muted">{a.email} · {a.kind === "percent" ? `${Number(a.rate)}%` : Number(a.rate)} · {a.clicks} clicks · {a.conversions} sales · pending {a.pending ?? 0} · approved {a.approved ?? 0} · paid {a.paid ?? 0} {a.currency ?? ""}</span></p><AffiliateActions id={a.id} status={a.status} /></li>)}</ul> : <Empty title="No partners yet" />}
          {commissions.length > 0 && <ul className="divide-y divide-line text-sm">{commissions.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5"><span>{c.name}</span><b>{c.currency} {Number(c.amount).toFixed(2)}</b><Badge tone={c.status === "paid" ? "ok" : c.status === "void" ? "muted" : "warn"}>{c.status}</Badge><span className="text-xs text-muted">{c.basis.replace("_", " ")} · {fmtDate(c.created_at, ws.timezone, false)}{c.note ? ` · ${c.note}` : ""}</span><CommissionActions id={c.id} status={c.status} /></li>)}</ul>}
        </Card>
      </div>
    </>
  );
}
