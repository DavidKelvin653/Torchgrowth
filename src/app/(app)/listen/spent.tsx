"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { CURRENCIES } from "@/lib/minor";
import type { Spent } from "@/listen/spent";
import { date } from "./listen";
import { useListen } from "./op";

/** Hours and money, each for itself, so that a free post does not look as if it had cost nothing. */
export function SpentOn({ id, s, can, today }: { id: string; s: Spent; can: { edit: boolean }; today: string }) {
  const c = useListen(), [kind, setKind] = useState<"work" | "money" | null>(null), [f, setF] = useState({ on: today, hours: "", minutes: "", amount: "", currency: "NGN", note: "" }), up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }), h = Math.floor(s.minutes / 60), m = s.minutes % 60;
  return <section aria-label="What it took"><h2 className="mt-8 text-lg font-semibold">What it took</h2>
    {s.rows.length ? <dl className="mt-2 divide-y divide-line border-y border-line"><div className="flex justify-between gap-4 py-2.5"><dt>Hours of work</dt><dd className="font-semibold tabular-nums">{s.minutes ? `${h} h${m ? ` ${m} min` : ""}` : "None written down"}</dd></div><div className="flex justify-between gap-4 py-2.5"><dt>Expenses</dt><dd className="text-right font-semibold tabular-nums">{s.money.join(" + ") || "None written down"}</dd></div></dl> : <p className="mt-1 text-muted">Nothing written down yet. Answers cost no advertising money, but they take time.</p>}
    {kind ? <Form className="mt-4 grid gap-4 border-l-2 border-ember pl-4" onSubmit={async (e) => { e.preventDefault(); const x = { id, kind, on: f.on, note: f.note }; if (await c.op("spent.add", kind === "work" ? { ...x, hours: Number(f.hours) || 0, minutes: Number(f.minutes) || 0 } : { ...x, amount: f.amount, currency: f.currency })) { setKind(null); setF({ ...f, hours: "", minutes: "", amount: "", note: "" }); } }}>
      <label><span className="label">Day</span><input type="date" className="input" required max={today} value={f.on} onChange={up("on")} /></label>
      {kind === "work" ? <div className="grid grid-cols-2 gap-3"><label><span className="label">Hours</span><input type="number" inputMode="numeric" min={0} max={24} className="input" value={f.hours} onChange={up("hours")} /></label><label><span className="label">Minutes</span><input type="number" inputMode="numeric" min={0} max={59} className="input" value={f.minutes} onChange={up("minutes")} /></label></div>
        : <div className="grid grid-cols-[1fr_auto] gap-3"><label><span className="label">Amount</span><input inputMode="decimal" className="input" required maxLength={20} value={f.amount} onChange={up("amount")} /></label><label><span className="label">Currency</span><select className="input" value={f.currency} onChange={up("currency")}>{CURRENCIES.map((x) => <option key={x}>{x}</option>)}</select></label></div>}
      <label><span className="label">What for? (you can leave this empty)</span><input className="input" maxLength={200} value={f.note} onChange={up("note")} /></label><div className="flex gap-2"><Button variant="primary" disabled={c.busy}>Write it down</Button><Button type="button" variant="ghost" onClick={() => setKind(null)}>Cancel</Button></div></Form>
      : can.edit && <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={() => setKind("work")}>Add hours</Button><Button size="sm" onClick={() => setKind("money")}>Add an expense</Button></div>}<ErrorText error={c.error} />
    {s.rows.length > 0 && <details className="mt-3"><summary className="min-h-11 cursor-pointer py-2.5 font-medium">Every entry</summary><ul className="divide-y divide-line border-y border-line">{s.rows.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 [overflow-wrap:anywhere]">{r.what}<span className="block text-sm text-muted">{[date(r.on), r.note].filter(Boolean).join(", ")}</span></span>{can.edit && <Button size="sm" variant="ghost" disabled={c.busy} aria-label={`Delete ${r.what} on ${date(r.on)}`} onClick={() => { if (confirm("Delete this entry?")) void c.op("spent.remove", { id: r.id }); }}>Delete</Button>}</li>)}</ul><p className="mt-2 text-sm text-muted">This is only for this mission. What you pay also belongs in your expenses under Money.</p></details>}</section>;
}
