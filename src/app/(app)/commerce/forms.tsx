"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

function useCom() { const api = useApi(); const a = useAction(); return { ...a, op: (op: string, b: Record<string, unknown>) => a.run(() => api("/api/commerce", { body: { op, ...b } })) }; }

export function OrderForm() {
  const { op, busy, error } = useCom();
  const [f, setF] = useState({ externalRef: "", email: "", total: "", currency: "NGN", promoCode: "", affiliateCode: "", date: new Date().toISOString().slice(0, 16) });
  return <Form className="mt-2 grid gap-2 sm:grid-cols-2 [&>*]:min-w-0" onSubmit={(e) => { e.preventDefault(); void op("order.record", { order: { externalRef: f.externalRef, email: f.email || null, total: Number(f.total), currency: f.currency, promoCode: f.promoCode || null, affiliateCode: f.affiliateCode || null, occurredAt: new Date(f.date).toISOString() } }); }}>
    <label className="label">Order number<input className="input" required value={f.externalRef} onChange={(e) => setF({ ...f, externalRef: e.target.value })} /></label>
    <label className="label">Customer email<input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
    <label className="label">Total<input className="input" required inputMode="decimal" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} /></label>
    <label className="label">Currency<input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
    <label className="label">Promo code<input className="input" value={f.promoCode} onChange={(e) => setF({ ...f, promoCode: e.target.value.toUpperCase() })} /></label>
    <label className="label">Partner code<input className="input" value={f.affiliateCode} onChange={(e) => setF({ ...f, affiliateCode: e.target.value.toUpperCase() })} /></label>
    <label className="label">When<input className="input" type="datetime-local" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
    <div className="flex items-end"><Button disabled={busy || !f.externalRef || !f.total}>Record order</Button></div><ErrorText error={error} /></Form>;
}

export function PromotionForm() {
  const { op, busy, error } = useCom();
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ code: "", description: "", kind: "percent", value: "10", currency: "NGN", start: today, end: today });
  return <Form className="mt-2 grid gap-2 sm:grid-cols-2 [&>*]:min-w-0" onSubmit={(e) => { e.preventDefault(); void op("promotion.draft", { promotion: { code: f.code, description: f.description, kind: f.kind, value: Number(f.value || 0), currency: f.kind === "fixed" ? f.currency : null, startsAt: new Date(`${f.start}T00:00`).toISOString(), endsAt: new Date(`${f.end}T23:59`).toISOString() } }); }}>
    <label className="label">Code<input className="input" required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></label>
    <label className="label">Type<select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="percent">Percent off</option><option value="fixed">Amount off</option><option value="free_shipping">Free shipping</option></select></label>
    <label className="label sm:col-span-2">Description<input className="input" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
    {f.kind !== "free_shipping" && <label className="label">Value<input className="input" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label>}
    {f.kind === "fixed" && <label className="label">Currency<input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>}
    <label className="label">Starts<input className="input" type="date" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
    <label className="label">Ends<input className="input" type="date" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
    <div><Button disabled={busy}>Save draft</Button></div><ErrorText error={error} /></Form>;
}
export function PromotionActions({ id, status }: { id: string; status: string }) {
  const { op, busy } = useCom();
  if (status === "ended") return null;
  return status === "draft" ? <Button size="sm" variant="primary" disabled={busy} onClick={() => op("promotion.status", { id, status: "active" })}>Activate</Button> : <Button size="sm" disabled={busy} onClick={() => op("promotion.status", { id, status: "ended" })}>End</Button>;
}

type P = { slug: string; terms: string; defaultKind: string; defaultRate: number; currency: string | null; cookieDays: number; published: boolean } | null;
export function ProgramForm({ current }: { current: P }) {
  const { op, busy, error } = useCom();
  const [f, setF] = useState({ slug: current?.slug ?? "", terms: current?.terms ?? "", defaultKind: current?.defaultKind ?? "percent", defaultRate: String(current?.defaultRate ?? 10), currency: current?.currency ?? "NGN", cookieDays: current?.cookieDays ?? 30, published: current?.published ?? false });
  return <Form className="grid gap-2 text-sm sm:grid-cols-2 [&>*]:min-w-0" onSubmit={(e) => { e.preventDefault(); void op("program.save", { program: { ...f, defaultRate: Number(f.defaultRate), currency: f.defaultKind === "fixed" ? f.currency : f.currency || null, cookieDays: Number(f.cookieDays) } }); }}>
    <label className="label">Page address (/partners/…)<input className="input" required value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} /></label>
    <label className="label">Commission<select className="input" value={f.defaultKind} onChange={(e) => setF({ ...f, defaultKind: e.target.value })}><option value="percent">% of sale</option><option value="fixed">Fixed per sale</option></select></label>
    <label className="label">Rate<input className="input" inputMode="decimal" value={f.defaultRate} onChange={(e) => setF({ ...f, defaultRate: e.target.value })} /></label>
    <label className="label">Currency<input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
    <label className="label">Attribution window (days)<input className="input" type="number" min={1} max={365} value={f.cookieDays} onChange={(e) => setF({ ...f, cookieDays: Number(e.target.value) })} /></label>
    <label className="flex items-center gap-2 self-end"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.published} onChange={(e) => setF({ ...f, published: e.target.checked })} />Publish application page</label>
    <label className="label sm:col-span-2">Terms (shown to applicants)<textarea className="input !min-h-[90px]" required minLength={30} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></label>
    <div><Button variant="primary" disabled={busy}>Save programme</Button></div><ErrorText error={error} /></Form>;
}
export function AffiliateActions({ id, status }: { id: string; status: string }) {
  const { op, busy, error } = useCom();
  const [dest, setDest] = useState("");
  return <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
    {status !== "active" && <><input className="input !h-8 !min-h-8 !w-56 !py-0 text-xs" type="url" aria-label="Referral link destination" placeholder="Link destination https://…" value={dest} onChange={(e) => setDest(e.target.value)} /><Button size="sm" variant="primary" disabled={busy} onClick={() => op("affiliate.decide", { id, status: "active", destinationUrl: dest })}>Approve</Button></>}
    {status === "pending" && <Button size="sm" disabled={busy} onClick={() => op("affiliate.decide", { id, status: "rejected" })}>Decline</Button>}
    {status === "active" && <Button size="sm" disabled={busy} onClick={() => op("affiliate.decide", { id, status: "paused" })}>Pause</Button>}
    <ErrorText error={error} /></div>;
}
export function CommissionActions({ id, status }: { id: string; status: string }) {
  const { op, busy } = useCom();
  return <span className="flex gap-1">{status === "pending" && <Button size="sm" disabled={busy} onClick={() => op("commission.status", { id, status: "approved" })}>Approve</Button>}{status === "approved" && <Button size="sm" disabled={busy} onClick={() => op("commission.status", { id, status: "paid", note: "Paid outside Torch" })}>Mark paid</Button>}{["pending", "approved"].includes(status) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => op("commission.status", { id, status: "void" })}>Void</Button>}</span>;
}
