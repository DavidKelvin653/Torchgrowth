"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText } from "@/components/client";
import { plain, show, toMinor } from "@/lib/minor";
import { REPEATS } from "@/lib/profit";
import { useMoney } from "./lists";

const L = "label !mb-0", box = "mt-3 grid items-end gap-3 sm:grid-cols-2";
export function BillForm({ currency, today, open }: { currency: string; today: string; open: boolean }) {
  const { op, busy, error, setError } = useMoney(), empty = { supplier: "", category: "", amount: "", dueOn: today, every: "" }, [f, setF] = useState(empty), [id, setId] = useState<string | null>(null), set = (o: Partial<typeof f>) => setF({ ...f, ...o });
  const form = <Form className={box} onSubmit={(e) => { e.preventDefault(); const amount = toMinor(f.amount); if (!amount) return setError("Write an amount such as 12,500"); const key = id ?? crypto.randomUUID(); setId(key); void op("bill.add", { bill: { id: key, supplier: f.supplier, category: f.category || f.supplier.slice(0, 60), currency, amount, dueOn: f.dueOn, every: f.every || null } }).then((r) => { if (r) { setF(empty); setId(null); } }); }}>
    <label className={L}>Who to pay<input className="input mt-1.5" required maxLength={80} placeholder="Landlord" value={f.supplier} onChange={(e) => set({ supplier: e.target.value })} /></label><label className={L}>Bill amount ({currency})<input className="input mt-1.5" required inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} /></label>
    <label className={L}>Pay by<input type="date" className="input mt-1.5" required value={f.dueOn} onChange={(e) => set({ dueOn: e.target.value })} /></label><label className={L}>Repeats<select className="input mt-1.5" value={f.every} onChange={(e) => set({ every: e.target.value })}><option value="">No, only once</option>{Object.entries(REPEATS).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}</select></label>
    <label className={L}>Kind of cost<input className="input mt-1.5" maxLength={60} list="expense-kinds" placeholder="Rent" value={f.category} onChange={(e) => set({ category: e.target.value })} /></label><div><Button variant={open ? "primary" : "secondary"} disabled={busy}>Add bill</Button></div>
    {(f.every === "year" || f.every === "quarter") && <p className="text-sm text-muted sm:col-span-2">Your report shares this over {REPEATS[f.every].months} months, so one month does not look too bad.</p>}<div className="sm:col-span-2"><ErrorText error={error} /></div></Form>;
  return open ? <div className="mt-2">{form}</div> : <details className="mt-2 border-t border-line"><summary className="flex min-h-12 cursor-pointer items-center font-medium">Add a bill</summary><div className="pb-6">{form}</div></details>;
}
/** One tap for the usual case: all of it, today. */
export function PayBill({ id, supplier, amount, paid, currency, today, repeats }: { id: string; supplier: string; amount: number; paid: number; currency: string; today: string; repeats: boolean }) {
  const { op, busy, error, setError } = useMoney(), left = amount - paid, [key] = useState(() => crypto.randomUUID()), [more, setMore] = useState(false), [f, setF] = useState({ part: plain(left), on: today, bill: plain(amount) });
  const pay = (sum: number, paidOn: string) => void op("bill.pay", { payment: { key, id, amount: sum, paidOn } });
  return <div className="mt-1"><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} aria-label={`I paid ${supplier} ${show(left, currency)} today`} onClick={() => pay(left, today)}>I paid it today</Button><Button size="sm" variant="ghost" aria-expanded={more} aria-label={`Other choices for ${supplier}`} onClick={() => setMore(!more)}>{more ? "Close" : "Other"}</Button></div>
    {more && <div className="mt-2 grid gap-5 border-l-2 border-line pl-4"><Form className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); const n = toMinor(f.part); if (!n) return setError("Write an amount such as 12,500"); pay(n, f.on); }}><label className={L}>Amount paid<input className="input mt-1.5" required inputMode="decimal" value={f.part} onChange={(e) => setF({ ...f, part: e.target.value })} /></label><label className={L}>Paid on<input type="date" className="input mt-1.5" required max={today} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /></label><Button disabled={busy}>Save payment</Button></Form>
      <Form className="grid items-end gap-3 sm:grid-cols-[1fr_auto]" onSubmit={(e) => { e.preventDefault(); const n = toMinor(f.bill); if (!n) return setError("Write an amount such as 12,500"); void op("bill.change", { id, amount: n }); }}><label className={L}>The whole bill is<input className="input mt-1.5" required inputMode="decimal" value={f.bill} onChange={(e) => setF({ ...f, bill: e.target.value })} /></label><Button disabled={busy}>Change bill</Button>{repeats && <p className="text-sm text-muted sm:col-span-2">The next bill starts from this amount too.</p>}</Form>
      {paid === 0 && <div><Button size="sm" disabled={busy} onClick={() => { if (confirm(`Remove this bill from ${supplier}?`)) void op("bill.remove", { id }); }}>Remove bill</Button></div>}</div>}<ErrorText error={error} /></div>;
}
export function StopRepeat({ id, supplier }: { id: string; supplier: string }) {
  const { op, busy, error } = useMoney();
  return <span><Button size="sm" disabled={busy} aria-label={`Stop repeating ${supplier}`} onClick={() => { if (confirm(`Stop making new bills for ${supplier}? Bills already here stay.`)) void op("bill.stop", { id }); }}>Stop</Button><ErrorText error={error} /></span>;
}
