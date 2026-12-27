import Link from "next/link";
import { show } from "@/lib/minor";
import { atLeast, type Role } from "@/lib/roles";
import { listTeam } from "@/domain/team";
import { balances, getCounts, listSellers, payouts, percent, sellerOf, sellerSales, statement, withoutSeller, type Balance, type Sale } from "@/payments/commission";
import { fmtDate } from "@/components/ui";
import { AddSeller, CountsForm, PaidForm, SellerForm, SoldBy, Statement, UndoPaid } from "./commission-ui";

type Ws = { id: string; name: string; role: Role; timezone: string };
const day = (d: string) => fmtDate(`${d}T12:00:00Z`, "UTC", false);
function Amounts({ rows }: { rows: Balance[] }) {
  if (!rows.length) return <p className="mt-1 text-muted">Nothing earned yet.</p>;
  return <>{rows.map((b) => <div key={b.currency} className="mt-1"><p className="text-3xl font-semibold tabular-nums">{show(Math.max(0, Number(b.owed)), b.currency)}</p><p className="text-sm text-muted">to be paid. {show(b.earned, b.currency)} earned, {show(b.paid, b.currency)} paid so far.{Number(b.coming) > 0 ? ` ${show(b.coming, b.currency)} more when customers finish paying.` : ""}</p>
    {Number(b.owed) < 0 && <p className="text-sm text-warn">{show(-Number(b.owed), b.currency)} too much was paid. It comes off the next commission.</p>}</div>)}</>;
}
function Lines({ sales, paid, links, undo }: { sales: Sale[]; paid: Awaited<ReturnType<typeof payouts>>; links: boolean; undo: boolean }) {
  if (!sales.length && !paid.length) return null;
  return <details className="mt-3"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">Sales and payments</summary>
    <ul className="divide-y divide-line">{sales.map((s) => <li key={s.invoice_id} className="flex justify-between gap-4 py-2.5"><span className="min-w-0"><span className="block truncate">{links ? <Link className="underline" href={`/money/${s.invoice_id}`}>{s.number}</Link> : s.number}{s.customer ? `, ${s.customer}` : ""}</span><span className="block text-sm text-muted">{percent(s.rate_bp)} of {show(s.goods, s.currency)}</span></span><span className="shrink-0 text-right tabular-nums">{show(s.earned, s.currency)}{Number(s.coming) > 0 && <span className="block text-sm text-muted">{show(s.coming, s.currency)} to come</span>}</span></li>)}</ul>
    {paid.length > 0 && <><h4 className="mt-4 font-medium">Paid out</h4><ul className="divide-y divide-line">{paid.map((p) => <li key={p.id} className="flex items-center justify-between gap-4 py-2.5"><span>{day(p.paid_on)}</span><span className="flex items-center gap-3 tabular-nums">{show(p.amount, p.currency)}{undo && <UndoPaid id={p.id} what={show(p.amount, p.currency)} />}</span></li>)}</ul></>}</details>;
}
/** A seller's own commission. Never anybody else's. */
export async function MyCommission({ ws, userId, quiet = false }: { ws: Ws; userId: string; quiet?: boolean }) {
  const s = await sellerOf(ws.id, userId);
  if (!s) return quiet ? null : <p className="mt-6 max-w-prose text-muted">You have no commission set up. The owner does that. You can only ever see your own here.</p>;
  const [b, sales, paid] = await Promise.all([balances(ws.id, s.id), sellerSales(ws.id, s.id), payouts(ws.id, s.id)]);
  return <section aria-label="Your commission" className="mt-6"><h2 className="text-sm text-muted">Your commission, {percent(s.rate_bp)}</h2><Amounts rows={b} /><Lines sales={sales} paid={paid} links={false} undo={false} /></section>;
}
export async function Commission({ ws, userId }: { ws: Ws; userId: string }) {
  if (!atLeast(ws.role, "manager")) return <MyCommission ws={ws} userId={userId} />;
  const owner = ws.role === "owner", [sellers, all, team, counts, missed] = await Promise.all([listSellers(ws.id), balances(ws.id), owner ? listTeam(ws.id) : [], getCounts(ws.id), withoutSeller(ws.id)]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ws.timezone }).format(new Date()), pick = sellers.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, rate: s.rate_bp }));
  const rows = await Promise.all(sellers.map(async (s) => ({ s, b: all.filter((x) => x.seller_id === s.id), sales: await sellerSales(ws.id, s.id), paid: await payouts(ws.id, s.id) })));
  return <section aria-label="Commission" className="mt-6">
    <p className="max-w-prose text-sm text-muted">Worked out from money customers really paid, without tax and delivery. Torch pays nobody. You pay, then write it down here.</p>
    {rows.map(({ s, b, sales, paid }) => { const mine = !owner && s.user_id === userId; return <article key={s.id} aria-label={s.name} className="mt-8 border-t border-line pt-6"><h3 className="break-words text-lg font-semibold">{s.name}<span className="font-normal text-muted">, {percent(s.rate_bp)}{s.active ? "" : ", stopped"}</span></h3><Amounts rows={b} />
      <div className="mt-3 flex flex-wrap items-start gap-2">{!mine && b.filter((x) => Number(x.owed) > 0).map((x) => <PaidForm key={x.currency} sellerId={s.id} name={s.name} owed={Number(x.owed)} currency={x.currency} today={today} many={b.length > 1} />)}{b.length > 0 && <Statement text={statement(ws.name, s, b, sales)} />}{owner && <SellerForm s={{ id: s.id, name: s.name, rate: s.rate_bp, active: s.active }} />}</div>
      <Lines sales={sales} paid={paid} links undo={!mine} /></article>; })}
    {!sellers.length && !owner && <p className="mt-6 text-muted">The owner has not added anyone who earns commission yet.</p>}
    {owner && <div className="mt-10 border-t border-line pt-6"><h3 className="text-lg font-semibold">{sellers.length ? "Add someone" : "Who earns commission?"}</h3><AddSeller team={team.filter((m) => !sellers.some((s) => s.user_id === m.id)).map((m) => ({ id: m.id, email: m.email }))} />
      {sellers.length > 0 && <CountsForm value={counts} />}</div>}
    {sellers.length > 0 && missed.length > 0 && <details className="mt-10 border-t border-line pt-4"><summary className="flex min-h-11 cursor-pointer items-center font-medium">Paid sales without commission ({missed.length === 50 ? "50 or more" : missed.length})</summary><ul className="divide-y divide-line">{missed.map((i) => <li key={i.id} className="py-3"><p><Link className="underline" href={`/money/${i.id}`}>{i.number}</Link>{i.customer ? `, ${i.customer}` : ""}, <span className="tabular-nums">{show(i.total, i.currency)}</span></p><SoldBy invoiceId={i.id} sellers={pick} value={undefined} rate={null} /></li>)}</ul></details>}
  </section>;
}
