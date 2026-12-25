"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { plain, show, toMinor } from "@/lib/minor";
import { useOrders } from "../orders/ui";

const L = "label !mb-0";
export function PlanButtons({ price, payUrl, cancelled, running }: { price: string; payUrl: string | null; cancelled: boolean; running: boolean }) {
  const { op, busy, error } = useOrders("/api/plan");
  return <><div className="flex flex-wrap gap-2">{payUrl ? <Button asChild variant="primary"><a href={payUrl}>Pay {price}</a></Button> : <Button variant="primary" disabled={busy} onClick={() => void op("pay", {}).then((r) => { if (r) window.location.assign(r.url as string); })}>{running ? "Pay for the next month" : "Continue with Torch"}, {price}</Button>}
    {!cancelled && <Button disabled={busy} onClick={() => { if (confirm("Stop your plan? You keep the time you already have, and nothing is deleted.")) void op("cancel", {}); }}>Stop my plan</Button>}</div><ErrorText error={error} /></>;
}
export function BillingForm({ brands, now }: { brands: { id: string; name: string }[]; now: { workspaceId: string; on: boolean; price: number; currency: string; trialDays: number } | null }) {
  const { op, busy, error, setError } = useOrders("/api/plans"), [saved, setSaved] = useState(false);
  const [f, setF] = useState({ brand: now?.workspaceId ?? brands[0]?.id ?? "", price: now ? plain(now.price).replace(/\.00$/, "") : "", currency: now?.currency ?? "NGN", days: String(now?.trialDays ?? 30) }), price = toMinor(f.price);
  const save = (on: boolean) => {
    const d = Number(f.days); setSaved(false);
    if (!price || price < 100) return setError("Write the price for one month"); if (!/^\d+$/.test(f.days) || d > 90) return setError("Free days can be from 0 to 90");
    if (on && !now?.on && !confirm(`Start asking businesses that joined by link for ${show(price, f.currency)} a month, after ${d} free days?`)) return;
    void op("settings", { settings: { workspaceId: f.brand, on, price, currency: f.currency, trialDays: d } }).then((r) => setSaved(Boolean(r)));
  };
  return <Form className="mt-5 grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); save(true); }}>
    <div className="grid grid-cols-[1fr_7rem] gap-3"><label className={L}>Price for one month<input required inputMode="decimal" className="input mt-1.5" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label><label className={L}>Currency<select className="input mt-1.5" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{["NGN", "GHS", "KES", "ZAR", "USD"].map((x) => <option key={x}>{x}</option>)}</select></label></div>
    <label className={L}>Free days at the start<input required inputMode="numeric" className="input mt-1.5" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></label>
    {brands.length > 1 && <label className={L}>Which of your brands sends the invoices?<select className="input mt-1.5" value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })}>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy}>{now?.on ? "Save" : "Start billing"}</Button>{now?.on && <Button type="button" disabled={busy} onClick={() => { if (confirm("Stop billing? Every business can keep using Torch without paying.")) save(false); }}>Stop billing</Button>}</div>
    {now?.on && <p className="text-sm text-muted">A new price is for businesses that join from now on. The others keep the price they were shown.</p>}{saved && <p role="status" className="text-sm text-ok">Saved</p>}<ErrorText error={error} /></Form>;
}
export function GiveDays({ id, name }: { id: string; name: string }) {
  const { op, busy, error } = useOrders("/api/plans");
  return <div><Button size="sm" disabled={busy} aria-label={`Give ${name} 30 free days`} onClick={() => { if (confirm(`Give ${name} 30 more free days?`)) void op("days", { id, days: 30 }); }}>Give 30 free days</Button><ErrorText error={error} /></div>;
}
