import { requireWs } from "@/lib/page";
import { show } from "@/lib/minor";
import { getBilling, GRACE_DAYS, listPlans, planOf, type Plan } from "@/domain/plans";
import { getSettings } from "@/payments/records";
import { q1 } from "@/lib/db";
import { PageHeader, fmtDate } from "@/components/ui";
import { BillingForm, GiveDays, PlanButtons } from "./ui";

export const metadata = { title: "Plan" };
const STATE: Record<Plan["state"], string> = { free: "Free until", active: "Paid until", due: "Ended, waiting for payment since", ended: "Paused, ended" };
export default async function PlanPage() {
  const { ws, user, workspaces } = await requireWs(), day = (d: Date) => fmtDate(d, ws.timezone, false);
  if (user.role === "owner") {
    const b = await getBilling(), list = b?.is_on ? await listPlans() : [], bill = b?.workspace_id ?? ws.id, canPay = Boolean((await getSettings(bill)).pay_details) || Boolean(await q1(`SELECT 1 FROM payment_accounts WHERE workspace_id=$1 AND status='connected' AND mode='live'`, [bill]));
    return <><PageHeader title="Plan" subtitle="What businesses that joined by your link pay each month" />
      <p className="mt-6 max-w-prose">Each month is a normal invoice from your brand, under Money. A business is paid up only when that invoice is paid. Torch never takes money by itself.</p>
      {!canPay && <p className="mt-3 max-w-prose border-l-2 border-ember pl-3 text-sm">Nobody can pay you yet. Add your bank details or connect Paystack under Money first.</p>}
      <BillingForm brands={workspaces.filter((w) => w.role === "owner").map((w) => ({ id: w.id, name: w.name }))} now={b ? { workspaceId: b.workspace_id, on: b.is_on, price: Number(b.price), currency: b.currency, trialDays: b.trial_days } : null} />
      {b?.is_on && <section className="mt-12 max-w-3xl"><h2 className="text-lg font-semibold">Businesses</h2>{list.length ? <ul className="mt-2 divide-y divide-line">{list.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 py-3"><span className="min-w-0 flex-1 basis-52"><span className="block truncate font-medium">{p.name}</span><span className="text-sm text-muted">{STATE[p.state]} {day(p.until)}, {show(p.price, p.currency)} a month{p.cancelled ? ", will not continue" : ""}</span></span><GiveDays id={p.id} name={p.name} /></li>)}</ul> : <p className="mt-2 text-muted">No business has joined yet. Make a link under People.</p>}</section>}</>;
  }
  const p = await planOf(ws.id);
  if (!p) return <><PageHeader title="Plan" /><p className="mt-6 text-muted">You have nothing to pay.</p></>;
  const price = show(p.price, p.currency), title = { free: `Free until ${day(p.until)}`, active: `Paid until ${day(p.until)}`, due: "Time to pay for the next month", ended: "Your plan has ended" }[p.state];
  const line = p.cancelled && p.state !== "ended" ? `Your plan will not continue after ${day(p.until)}.` : { free: `After that it is ${price} a month. You decide; nothing is taken automatically.`, active: "We prepare the next invoice a few days before. Nothing is taken automatically.", due: `Everything keeps working until ${day(p.stops)}.`, ended: "New work is paused. Nothing was deleted." }[p.state];
  return <><PageHeader title={title} subtitle={line} />
    <div className="mt-8 grid max-w-xl gap-6">{ws.role === "owner" ? <PlanButtons price={price} payUrl={p.payUrl} cancelled={p.cancelled} running={p.state === "active"} /> : <p className="text-muted">The owner of this business can pay or stop the plan.</p>}
      <section><h2 className="font-semibold">If you stop</h2><p className="mt-1 text-sm text-muted">{GRACE_DAYS} days after your time ends, you can no longer start new work. You can still see everything, download your money records, finish open orders, answer customers and record payments. Customer messages and payments keep arriving.</p></section></div></>;
}
