"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { toMinor } from "@/lib/minor";
import { OWNER } from "@/lib/profit";

export function useMoney() {
  const api = useApi(), a = useAction();
  return { ...a, op: (op: string, body: object = {}) => a.run(() => api<Record<string, unknown>>("/api/payments", { body: { op, ...body } })) };
}
export function Review({ rows, manage }: { rows: { id: string; amount: string; reason: string; number: string | null; invoiceId: string | null; test: boolean; when: string }[]; manage: boolean }) {
  const { op, busy, error } = useMoney();
  return <ul className="divide-y divide-line">{rows.map((r) => <li key={r.id} className="py-4"><p className="font-medium">{r.amount} received{r.number ? ` for ${r.number}` : ""}{r.test ? " (test)" : ""}</p><p className="text-sm text-muted">{r.reason}. {r.when}</p>
    {manage && <div className="mt-2 flex flex-wrap gap-2">{r.invoiceId && <Button size="sm" disabled={busy} onClick={() => { const note = prompt(`Count this towards ${r.number}? Write a short note.`); if (note) void op("payment.review", { review: { id: r.id, decision: "count", note } }); }}>Count towards {r.number}</Button>}<Button size="sm" disabled={busy} onClick={() => { const note = prompt("Why set it aside? For example: refunded in Paystack."); if (note) void op("payment.review", { review: { id: r.id, decision: "set_aside", note } }); }}>Set aside</Button></div>}</li>)}<ErrorText error={error} /></ul>;
}
export function Promises({ rows, manage }: { rows: { id: string; number: string; customer: string | null; quote: string; promised_on: string }[]; manage: boolean }) {
  const { op, busy, error } = useMoney();
  const [dates, setDates] = useState<Record<string, string>>({});
  return <ul className="divide-y divide-line">{rows.map((p) => <li key={p.id} className="py-4"><p className="font-medium">{p.customer ?? "A customer"} may have promised to pay {p.number}</p><p className="text-sm text-muted">“{p.quote}”</p>
    {manage && <div className="mt-2 flex flex-wrap items-end gap-2"><label className="text-sm">Pay date<input type="date" className="input mt-1" value={dates[p.id] ?? p.promised_on} onChange={(e) => setDates({ ...dates, [p.id]: e.target.value })} /></label><Button disabled={busy} onClick={() => void op("promise.decide", { id: p.id, answer: { confirm: true, date: dates[p.id] ?? p.promised_on } })}>Confirm date</Button><Button disabled={busy} onClick={() => void op("promise.decide", { id: p.id, answer: { confirm: false } })}>Not a promise</Button></div>}</li>)}<ErrorText error={error} /></ul>;
}
export function Expenses({ rows, manage, today }: { rows: { id: string; spent_on: string; amount: string; category: string; note: string | null; own: string | null }[]; manage: boolean; today: string }) {
  const { op, busy, error, setError } = useMoney(), empty = { spentOn: today, amount: "", category: "", note: "" };
  const [f, setF] = useState(empty);
  return <section aria-label="Expenses" className="mt-10"><h2 className="mb-4 text-xl font-semibold">Paid</h2>
    {manage && <Form className="grid items-end gap-3 sm:grid-cols-[9rem_9rem_1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); const amount = toMinor(f.amount); if (!amount) return setError("Enter an amount such as 12,500"); void op("expense.add", { expense: { spentOn: f.spentOn, amount, currency: "NGN", category: f.category, note: f.note || null } }).then((r) => { if (r) setF(empty); }); }}>
      <label className="label !mb-0">Date<input type="date" required max={today} className="input mt-1.5" value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} /></label><label className="label !mb-0">Amount (₦)<input required inputMode="decimal" className="input mt-1.5" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
      <label className="label !mb-0">What for<input required maxLength={60} list="expense-kinds" className="input mt-1.5" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></label><datalist id="expense-kinds">{["Stock", "Delivery", "Rent", "Salaries", "Power and fuel", "Data and phone", "Adverts", "Bank charges", OWNER].map((k) => <option key={k} value={k} />)}</datalist>
      <label className="label !mb-0">Note<input maxLength={300} className="input mt-1.5" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label><Button variant="primary" disabled={busy}>Add expense</Button></Form>}
    <ErrorText error={error} />
    <ul className="mt-6 divide-y divide-line">{rows.map((r) => <li key={r.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 py-3"><div className="min-w-0"><p className="font-medium">{r.category}</p><p className="truncate text-sm text-muted">{r.spent_on}{r.note ? `, ${r.note}` : ""}</p></div><span className="tabular-nums">{r.amount}</span>{manage && !r.own && <Button size="sm" disabled={busy} aria-label={`Remove ${r.category} ${r.amount}`} onClick={() => { if (confirm(`Remove ${r.category}, ${r.amount}?`)) void op("expense.remove", { id: r.id }); }}>Remove</Button>}</li>)}</ul>
    {!rows.length && <p className="mt-6 text-muted">No expenses yet.</p>}
  </section>;
}
