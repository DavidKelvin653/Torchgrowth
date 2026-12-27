import { show } from "@/lib/minor";
import { REPEATS } from "@/lib/profit";
import { listRepeats, openBills } from "@/payments/bills";
import { Badge, fmtDate } from "@/components/ui";
import { BillForm, PayBill, StopRepeat } from "./bills-ui";

const day = (d: string) => fmtDate(`${d}T12:00:00Z`, "UTC", false);
/** What the business still has to pay. Torch makes the repeating ones by itself. */
export async function Bills({ ws, manage, currency }: { ws: { id: string; timezone: string }; manage: boolean; currency: string }) {
  const [bills, repeats] = await Promise.all([openBills(ws.id), listRepeats(ws.id)]), today = new Intl.DateTimeFormat("en-CA", { timeZone: ws.timezone }).format(new Date());
  const left = (b: (typeof bills)[number]) => Number(b.amount) - Number(b.paid), totals = [...new Set(bills.map((b) => b.currency))].map((c) => show(bills.filter((b) => b.currency === c).reduce((n, b) => n + left(b), 0), c));
  return <section aria-label="Bills to pay" className="mt-6"><h2 className="text-xl font-semibold">Bills to pay{totals.length > 0 && <span className="font-normal tabular-nums text-muted">, {totals.join(" and ")}</span>}</h2>
    {bills.length ? <ul className="mt-2 divide-y divide-line">{bills.map((b) => <li key={b.id} aria-label={b.supplier} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 py-4"><div className="min-w-0"><p className="break-words font-medium">{b.supplier}</p><p className="break-words text-sm text-muted">{b.category}, due {day(b.due_on)}{Number(b.paid) > 0 ? `, ${show(b.paid, b.currency)} of ${show(b.amount, b.currency)} paid` : ""}</p></div>
      <div className="text-right"><p className="font-medium tabular-nums">{show(left(b), b.currency)}</p>{b.days_late > 0 ? <Badge tone="bad">{b.days_late === 1 ? "1 day late" : `${b.days_late} days late`}</Badge> : b.days_late === 0 ? <Badge tone="warn">Due today</Badge> : null}</div>
      {manage && <div className="col-span-2"><PayBill key={`${b.amount} ${b.paid}`} id={b.id} supplier={b.supplier} amount={Number(b.amount)} paid={Number(b.paid)} currency={b.currency} today={today} repeats={Boolean(b.repeat_id)} /></div>}</li>)}</ul>
      : <p className="mt-2 max-w-prose text-muted">Nothing to pay. {manage && "Add rent, power or a supplier once, and Torch reminds you in time."}</p>}
    {manage && <BillForm currency={currency} today={today} open={!bills.length && !repeats.length} />}
    {repeats.length > 0 && <details className="mt-2 border-t border-line"><summary className="flex min-h-12 cursor-pointer items-center font-medium">Repeating bills ({repeats.length})</summary><ul className="divide-y divide-line pb-4">{repeats.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"><span className="min-w-0 break-words">{r.supplier}, <span className="tabular-nums">{show(r.amount, r.currency)}</span> <span className="text-muted">{REPEATS[r.every].label.toLowerCase()}</span></span>{manage && <StopRepeat id={r.id} supplier={r.supplier} />}</li>)}</ul></details>}
  </section>;
}
