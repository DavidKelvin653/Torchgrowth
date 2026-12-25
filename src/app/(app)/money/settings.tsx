"use client";
import { useState } from "react";
import { Badge, Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { useMoney } from "./lists";

type A = { mode: "test" | "live"; status: string; signing: boolean; last: string | null; url: string };
export function Account({ accounts, owner }: { accounts: A[]; owner: boolean }) {
  const api = useApi(), { run, busy, error } = useAction();
  const [key, setKey] = useState(""), [sign, setSign] = useState("");
  return <section className="mt-6 max-w-2xl"><h2 className="text-xl font-semibold">Your Paystack account</h2><p className="mt-1 text-muted">Customers pay straight into your own Paystack account. Torch never holds the money.</p>
    <ul className="mt-4 divide-y divide-line">{accounts.map((a) => <li key={a.mode} className="py-4"><p className="flex items-center gap-2 font-medium">{a.mode === "live" ? "Live" : "Test"} <Badge tone={a.status === "connected" ? "ok" : "bad"}>{a.status === "connected" ? "Connected" : "Key refused"}</Badge></p>
      <label className="label mt-3">Webhook address: paste it in Paystack under Settings, API Keys &amp; Webhooks<input readOnly className="input mt-1.5 font-mono !text-xs" value={a.url} onFocus={(e) => e.target.select()} /></label><p className="text-sm text-muted">{a.last ? `Last message from Paystack: ${a.last}` : "Paystack has not sent a message yet. Payments are still found, but a few minutes later."}{a.signing ? "" : " No signing secret saved."}</p>
      {owner && <Button className="mt-3" size="sm" disabled={busy} onClick={() => { if (confirm(`Disconnect the ${a.mode} account? Customers can no longer pay online with it.`)) void run(() => api("/api/payments/account", { method: "DELETE", body: { mode: a.mode } })); }}>Disconnect {a.mode}</Button>}</li>)}</ul>
    {owner ? <Form className="mt-4 grid gap-3" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/payments/account", { body: { secretKey: key, signingSecret: sign || null } }); setKey(""); setSign(""); }); }}>
      <label className="label !mb-0">Secret key<input type="password" required autoComplete="off" placeholder="sk_test_ or sk_live_" className="input mt-1.5" value={key} onChange={(e) => setKey(e.target.value)} /></label><label className="label !mb-0">Webhook signing secret (if Paystack shows one)<input type="password" autoComplete="off" placeholder="whsec_" className="input mt-1.5" value={sign} onChange={(e) => setSign(e.target.value)} /></label>
      <p className="text-sm text-muted">Both are stored encrypted and never shown again. Start with your test key.</p><div><Button variant="primary" disabled={busy}>{busy ? "Checking with Paystack…" : accounts.length ? "Save key" : "Connect Paystack"}</Button></div></Form> : <p className="mt-4 text-sm text-muted">Only the owner can connect or change this account.</p>}<ErrorText error={error} />
  </section>;
}
export function PaymentSettings({ s, manage }: { s: { reminders_on: boolean; receipts_on: boolean; reminder_days: number[]; pay_details: string | null }; manage: boolean }) {
  const { op, busy, error, setError } = useMoney();
  const [f, setF] = useState({ r: s.reminders_on, c: s.receipts_on, before: String(-(s.reminder_days.find((d) => d < 0) ?? 0)), on: s.reminder_days.includes(0), after: s.reminder_days.filter((d) => d > 0).join(", "), pay: s.pay_details ?? "" }), [saved, setSaved] = useState(false);
  return <Form className="mt-10 grid max-w-2xl gap-4" onChange={() => setSaved(false)} onSubmit={(e) => { e.preventDefault(); const days = [...(Number(f.before) > 0 ? [-Number(f.before)] : []), ...(f.on ? [0] : []), ...f.after.split(/[,\s]+/).filter(Boolean).map(Number)]; if (!days.length || days.some((d) => !Number.isInteger(d))) return setError("Choose at least one reminder day"); void op("settings", { settings: { remindersOn: f.r, receiptsOn: f.c, reminderDays: days, payDetails: f.pay.trim() || null } }).then((r) => setSaved(Boolean(r))); }}>
    <h2 className="text-xl font-semibold">Messages and transfers</h2>
    <fieldset disabled={!manage} className="grid gap-4"><label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" checked={f.r} onChange={(e) => setF({ ...f, r: e.target.checked })} />Remind customers about unpaid invoices</label>
      {f.r && <div className="grid gap-3 sm:grid-cols-3"><label className="label !mb-0">Days before it is due<input type="number" min={0} max={30} className="input mt-1.5" value={f.before} onChange={(e) => setF({ ...f, before: e.target.value })} /></label><label className="flex items-center gap-3 self-end pb-3"><input type="checkbox" className="size-5" checked={f.on} onChange={(e) => setF({ ...f, on: e.target.checked })} />On the due date</label><label className="label !mb-0">Days after<input inputMode="numeric" placeholder="3, 7" className="input mt-1.5" value={f.after} onChange={(e) => setF({ ...f, after: e.target.value })} /></label></div>}
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" checked={f.c} onChange={(e) => setF({ ...f, c: e.target.checked })} />Send a receipt when Paystack confirms a payment</label>
      <label className="label !mb-0">Bank details for transfers, shown on invoices<textarea rows={3} maxLength={500} className="input mt-1.5" value={f.pay} onChange={(e) => setF({ ...f, pay: e.target.value })} /></label></fieldset>
    <p className="text-sm text-muted">Messages go by WhatsApp or email once those are set up under Messages. Customers who sent STOP are never messaged.</p>{manage && <div className="flex items-center gap-3"><Button variant="primary" disabled={busy}>Save settings</Button>{saved && <span role="status" className="text-sm text-muted">Saved</span>}</div>}<ErrorText error={error} />
  </Form>;
}
