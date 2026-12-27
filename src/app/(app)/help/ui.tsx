"use client";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import { findHelp } from "@/lib/help";

function useHelp(path = "/api/help") { const api = useApi(), a = useAction(); return { ...a, op: (op: string, body: object) => a.run(() => api<Record<string, unknown>>(path, { body: { op, ...body } })) }; }
export function AskForm({ from, staff }: { from: string | null; staff: boolean }) {
  const { op, busy, error } = useHelp(), [body, setBody] = useState(""), [id, setId] = useState<string | null>(null), [sent, setSent] = useState(false), fits = body.trim().length > 8 ? findHelp(body, { staff, max: 3 }) : [];
  return <Form className="mt-4 grid max-w-xl gap-3" onSubmit={(e) => { e.preventDefault(); const key = id ?? crypto.randomUUID(); setId(key); void op("ask", { question: { id: key, body, page: from } }).then((r) => { if (r) { setBody(""); setId(null); setSent(true); } }); }}>
    <label className="label !mb-0">Your question<textarea className="input mt-1.5" required minLength={5} maxLength={2000} rows={4} value={body} onChange={(e) => { setBody(e.target.value); setSent(false); }} /></label>
    {fits.length > 0 && <div aria-live="polite" className="text-sm"><p className="text-muted">This may already help:</p><ul>{fits.map((a) => <li key={a.id}><Link className="inline-flex min-h-11 items-center underline underline-offset-2" target="_blank" href={`/help?a=${a.id}`}>{a.title}</Link></li>)}</ul></div>}
    <div><Button disabled={busy}>Send question</Button></div>{sent && <p role="status">Sent. The answer comes to this page.</p>}<ErrorText error={error} /></Form>;
}
export function MoreForm({ id }: { id: string }) {
  const { op, busy, error } = useHelp(), [open, setOpen] = useState(false), [body, setBody] = useState(""), [key] = useState(() => crypto.randomUUID());
  if (!open) return <Button size="sm" onClick={() => setOpen(true)}>Write more</Button>;
  return <Form className="grid w-full max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); void op("more", { message: { key, id, body } }); }}><label className="label !mb-0">Your message<textarea className="input mt-1.5" required minLength={5} maxLength={2000} rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></label><div className="flex gap-2"><Button size="sm" disabled={busy}>Send</Button><Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button></div><ErrorText error={error} /></Form>;
}
export function Solved({ id }: { id: string }) {
  const { op, busy, error } = useHelp();
  return <span><Button size="sm" variant="ghost" disabled={busy} onClick={() => void op("solved", { id })}>This is solved</Button><ErrorText error={error} /></span>;
}
export function DeskReply({ id, closed }: { id: string; closed: boolean }) {
  const { op, busy, error } = useHelp("/api/help/desk"), [body, setBody] = useState(""), [key] = useState(() => crypto.randomUUID());
  return <Form className="mt-3 grid max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); void op("answer", { message: { key, id, body } }); }}><label className="label !mb-0">Your answer<textarea className="input mt-1.5" required maxLength={2000} rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></label>
    <div className="flex flex-wrap gap-2"><Button disabled={busy}>Send answer</Button>{!closed && <Button type="button" variant="ghost" disabled={busy} onClick={() => void op("close", { id })}>Close without answer</Button>}</div><ErrorText error={error} /></Form>;
}
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function SupportForm({ value }: { value: { whatsapp: string; days: number[]; opens: string; closes: string; replyHours: number } }) {
  const { op, busy, error } = useHelp("/api/help/desk"), [f, setF] = useState({ ...value, replyHours: String(value.replyHours) }), [saved, setSaved] = useState(false), set = (o: Partial<typeof f>) => { setSaved(false); setF({ ...f, ...o }); }, L = "label !mb-0";
  return <Form className="mt-4 grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); void op("settings", { support: { ...f, replyHours: Number(f.replyHours) } }).then((r) => setSaved(Boolean(r))); }}>
    <label className={L}>Support number on WhatsApp<input className="input mt-1.5" type="tel" maxLength={30} placeholder="0803 000 0000" value={f.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} /></label><p className="-mt-2 text-sm text-muted">Shown on the Help page and also on the sign-in page, where anyone can read it. Use a number for work.</p>
    <fieldset><legend className="text-sm font-medium">Open on</legend><div className="mt-1 flex flex-wrap gap-x-4">{DAYS.map((d, i) => <label key={d} className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={f.days.includes(i + 1)} onChange={(e) => set({ days: e.target.checked ? [...f.days, i + 1] : f.days.filter((x) => x !== i + 1) })} />{d}</label>)}</div></fieldset>
    <div className="grid gap-4 sm:grid-cols-3"><label className={L}>From<input className="input mt-1.5" type="time" required value={f.opens} onChange={(e) => set({ opens: e.target.value })} /></label><label className={L}>To<input className="input mt-1.5" type="time" required value={f.closes} onChange={(e) => set({ closes: e.target.value })} /></label><label className={L}>Answer within (open hours)<input className="input mt-1.5" type="number" min={1} max={72} required value={f.replyHours} onChange={(e) => set({ replyHours: e.target.value })} /></label></div>
    <p className="text-sm text-muted">Businesses see this as a promise. Choose a time you can keep.</p><div className="flex items-center gap-3"><Button variant="primary" disabled={busy}>Save support contact</Button>{saved && <span role="status" className="text-sm text-muted">Saved</span>}</div><ErrorText error={error} /></Form>;
}
