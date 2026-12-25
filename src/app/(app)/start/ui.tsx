"use client";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { phoneOf } from "@/lib/intake";
import { plain, show, toMinor } from "@/lib/minor";
import { useOrders } from "../orders/ui";

const L = "label !mb-0", PATH = "/api/setup";
export function PayForm() {
  const { op, busy, error } = useOrders(PATH), [f, setF] = useState({ bank: "", number: "", name: "" }), save = (remind: boolean) => void op("pay", { pay: { ...f, remind } });
  return <Form className="grid max-w-lg gap-4" onSubmit={(e) => { e.preventDefault(); save(true); }}>
    <label className={L}>Bank<input required maxLength={80} className="input mt-1.5" value={f.bank} onChange={(e) => setF({ ...f, bank: e.target.value })} /></label>
    <label className={L}>Account number<input required inputMode="numeric" maxLength={20} className="input mt-1.5" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></label>
    <label className={L}>Name on the account<input required maxLength={120} className="input mt-1.5" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
    <p className="text-sm text-muted">Torch can also remind customers the day before a payment is due, on the day and 3 days after, and send a receipt when you confirm the money. This starts once WhatsApp or email is connected.</p>
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy}>Save, and remind customers for me</Button><Button type="button" disabled={busy} onClick={(e) => { if (e.currentTarget.form!.reportValidity()) save(false); }}>Save without reminders</Button></div><ErrorText error={error} /></Form>;
}
type Product = { id: string; name: string; price: number };
export function FirstInvoice({ products, currency }: { products: Product[]; currency: string }) {
  const { op, busy, error, setError } = useOrders(PATH), one = products[0];
  const [f, setF] = useState({ name: "", phone: "", productId: one?.id ?? "", item: "", quantity: "1", price: one ? plain(one.price).replace(/\.00$/, "") : "" }), price = toMinor(f.price), total = (price ?? 0) * (Number(f.quantity) || 0);
  const send = () => {
    const phone = phoneOf(f.phone, currency), item = products.find((p) => p.id === f.productId)?.name ?? f.item.trim();
    if (!phone) return setError("Check the customer's phone number, for example 0803 000 0000"); if (!price || !/^\d{1,5}$/.test(f.quantity)) return setError("Check the price and how many");
    void op("invoice", { invoice: { name: f.name, phone, item, productId: f.productId || null, quantity: Number(f.quantity), price } });
  };
  return <Form className="grid max-w-lg gap-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
    <div className="grid gap-4 sm:grid-cols-2"><label className={L}>Customer&apos;s name<input required maxLength={120} className="input mt-1.5" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label><label className={L}>Their WhatsApp number<input required type="tel" maxLength={24} className="input mt-1.5" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label></div>
    <label className={L}>What are they buying?<select className="input mt-1.5" value={f.productId} onChange={(e) => { const p = products.find((x) => x.id === e.target.value); setF({ ...f, productId: e.target.value, price: p ? plain(p.price).replace(/\.00$/, "") : "" }); }}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}, {show(p.price, currency)}</option>)}<option value="">Something else</option></select></label>
    {!f.productId && <label className={L}>Name of the item<input required maxLength={160} className="input mt-1.5" value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} /></label>}
    <div className="grid grid-cols-2 gap-4"><label className={L}>How many<input required inputMode="numeric" className="input mt-1.5" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></label><label className={L}>Price each<input required inputMode="decimal" className="input mt-1.5" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label></div>
    <div className="flex flex-wrap items-center gap-3"><Button variant="primary" disabled={busy}>Make the invoice{total > 0 ? ` for ${show(total, currency)}` : ""}</Button></div><p className="text-sm text-muted">You share it yourself in the next step. Torch does not send it.</p><ErrorText error={error} /></Form>;
}
export function FactsForm({ have }: { have: string[] }) {
  const { op, busy, error } = useOrders(PATH), [f, setF] = useState({ location: "", hours: "" });
  return <Form className="mt-3 grid max-w-lg gap-4" onSubmit={(e) => { e.preventDefault(); void op("facts", { facts: f }); }}>
    {!have.includes("location") && <label className={L}>Where are you?<input maxLength={600} placeholder="12 Bode Thomas, Surulere, Lagos" className="input mt-1.5" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></label>}
    {!have.includes("hours") && <label className={L}>When are you open?<input maxLength={600} placeholder="Monday to Saturday, 9am to 6pm" className="input mt-1.5" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></label>}
    <div><Button disabled={busy || (!f.location.trim() && !f.hours.trim())}>Save</Button></div><ErrorText error={error} /></Form>;
}
export function Share({ s }: { s: { id: string; number: string; url: string; text: string; whatsapp: string | null } }) {
  const [copied, setCopied] = useState(false);
  return <div className="grid max-w-lg gap-3"><p className="[overflow-wrap:anywhere] rounded-[10px] border border-line p-3 text-sm">{s.text}</p><div className="flex flex-wrap gap-2">{s.whatsapp && <Button asChild variant="primary"><a href={s.whatsapp} target="_blank" rel="noreferrer">Share on WhatsApp</a></Button>}<Button onClick={() => void navigator.clipboard.writeText(s.text).then(() => setCopied(true))}>{copied ? "Copied" : "Copy the message"}</Button><Button asChild><Link href={s.url} target="_blank">See what the customer sees</Link></Button></div></div>;
}
