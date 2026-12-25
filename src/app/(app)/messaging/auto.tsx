"use client";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type Rule = { kind: string; enabled: boolean; answer: string };
const Q: Record<string, { title: string; how: string; ask?: string }> = {
  price: { title: "What does it cost?", how: "Uses the prices you saved in Stock and Library." },
  availability: { title: "Do you have it?", how: "Uses your live stock. Only items you count in Stock." },
  location: { title: "Where are you?", how: "", ask: "Your address, as customers should read it" },
  hours: { title: "When are you open?", how: "", ask: "Your opening hours, as customers should read them" },
  payment: { title: "How do I pay?", how: "", ask: "How customers pay you" },
};
export function AutoReplies({ rules, dailyLimit, owner, today, missed }: { rules: Rule[]; dailyLimit: number; owner: boolean; today: { answered: number; person: number }; missed: { thread_id: string; body: string; reason: string | null }[] }) {
  const api = useApi(), { run, busy, error } = useAction(), [r, setR] = useState(rules), [max, setMax] = useState(String(dailyLimit)), [saved, setSaved] = useState(false), [q, setQ] = useState(""), [a, setA] = useState<{ send: boolean; text?: string; to?: string; reason?: string } | null>(null);
  const set = (k: string, x: Partial<Rule>) => { setSaved(false); setR(r.map((v) => (v.kind === k ? { ...v, ...x } : v))); };
  return <section><h2 className="text-lg font-semibold">Automatic answers on WhatsApp</h2>
    <p className="mt-1 max-w-prose text-sm text-muted">Torch answers these five questions by itself, only when it understands the whole message and only with facts you confirmed. Complaints, refunds, discounts, health, threats and payment problems always go to a person. Everything is off until you switch it on.</p>
    <Form className="mt-4 grid max-w-2xl gap-6" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/messaging/auto-replies", { body: { op: "save", settings: { dailyLimit: Number(max), rules: r.map((x) => ({ kind: x.kind, enabled: x.enabled, answer: x.answer.trim() || null })) } } })).then((x) => setSaved(Boolean(x))); }}>
      <fieldset disabled={!owner} className="divide-y divide-line">{r.map((x) => <div key={x.kind} className="py-3"><label className="flex min-h-11 items-center gap-3 font-medium"><input type="checkbox" className="size-5" checked={x.enabled} onChange={(e) => set(x.kind, { enabled: e.target.checked })} />{Q[x.kind]!.title}</label>
        {Q[x.kind]!.ask ? <label className="label !mb-0 mt-1">{Q[x.kind]!.ask}<textarea rows={2} maxLength={600} className="input mt-1.5" value={x.answer} onChange={(e) => set(x.kind, { answer: e.target.value })} /></label> : <p className="text-sm text-muted">{Q[x.kind]!.how}</p>}</div>)}
        <label className="label !mb-0 pt-4">Most automatic answers in one day<input type="number" min={1} max={500} className="input mt-1.5 !block !w-32" value={max} onChange={(e) => { setSaved(false); setMax(e.target.value); }} /></label></fieldset>
      {owner ? <div className="flex items-center gap-3"><Button variant="primary" disabled={busy}>Confirm and save</Button>{saved && <span role="status" className="text-sm text-muted">Saved</span>}</div> : <p className="text-sm text-muted">Only the owner can change these.</p>}<ErrorText error={error} /></Form>
    {owner && <Form className="mt-8 max-w-2xl" onSubmit={(e) => { e.preventDefault(); void run(() => api<{ send: boolean }>("/api/messaging/auto-replies", { body: { op: "try", question: q } }), { refresh: false }).then((x) => { if (x) setA(x as typeof a); }); }}><h3 className="font-semibold">Try a question</h3><p className="text-sm text-muted">Uses your saved settings. Nothing is sent.</p><div className="mt-2 flex gap-2"><input aria-label="Question from a customer" maxLength={500} required className="input" value={q} onChange={(e) => setQ(e.target.value)} /><Button disabled={busy}>Try</Button></div>
      {a && <div role="status" className="mt-3">{a.send ? <p className="max-w-[85%] whitespace-pre-line rounded-[14px] bg-ember/15 px-3 py-2">{a.text}</p> : <p>{a.to === "person" ? "Goes to you at once" : "Waits for a person"}. {a.reason}.</p>}</div>}</Form>}
    {(today.answered > 0 || today.person > 0) && <p className="mt-6 text-sm">Today: {today.answered} answered, {today.person} passed to you.</p>}
    {missed.length > 0 && <div className="mt-6 max-w-2xl"><h3 className="font-semibold">Left for a person this week</h3><ul className="mt-1 divide-y divide-line">{missed.map((m, k) => <li key={k} className="py-2"><Link className="break-words hover:underline" href={`/messaging?tab=inbox&t=${m.thread_id}`}>{m.body.slice(0, 160)}</Link><p className="text-sm text-muted">{m.reason}</p></li>)}</ul></div>}
  </section>;
}
export function VoiceNotes({ s, providers, owner }: { s: { on: boolean; providerId: string; model: string; price: string }; providers: { id: string; label: string; is_paid: boolean }[]; owner: boolean }) {
  const api = useApi(), { run, busy, error, setError } = useAction(), [f, setF] = useState(s), [saved, setSaved] = useState(false), p = providers.find((x) => x.id === f.providerId);
  return <section><h2 className="text-lg font-semibold">Voice notes in writing</h2><p className="mt-1 max-w-prose text-sm text-muted">Shows the words beside the recording and marks the ones that may be wrong. Torch never answers a voice note by itself. The recording is sent to your own AI provider, and the cost counts towards your AI limits.</p>
    {!providers.length ? <p className="mt-3 text-sm">Add an OpenAI account, or your own speech server, in <Link className="underline" href="/ai">AI Engine</Link> first.</p> : <Form className="mt-4 grid max-w-2xl gap-4" onChange={() => setSaved(false)} onSubmit={(e) => { e.preventDefault(); const n = f.price.trim() ? Number(f.price) : null; if (n !== null && !Number.isFinite(n)) return setError("The price must be a number"); void run(() => api("/api/messaging/voice", { body: { on: f.on, providerId: f.providerId || null, model: f.model.trim() || null, pricePerMinute: n } })).then((x) => setSaved(Boolean(x))); }}>
      <fieldset disabled={!owner} className="grid gap-4"><label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" checked={f.on} onChange={(e) => setF({ ...f, on: e.target.checked })} />Write out voice notes from customers</label>
        <div className="grid gap-3 sm:grid-cols-3"><label className="label !mb-0">Provider<select className="input mt-1.5" value={f.providerId} onChange={(e) => setF({ ...f, providerId: e.target.value })}><option value="">Choose</option>{providers.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label><label className="label !mb-0">Speech model<input maxLength={120} placeholder="whisper-1" className="input mt-1.5" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></label>{p?.is_paid !== false && <label className="label !mb-0">Price per minute (US$)<input inputMode="decimal" className="input mt-1.5" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label>}</div></fieldset>
      {owner ? <div className="flex items-center gap-3"><Button variant="primary" disabled={busy}>Save voice notes</Button>{saved && <span role="status" className="text-sm text-muted">Saved</span>}</div> : <p className="text-sm text-muted">Only the owner can change this.</p>}<ErrorText error={error} /></Form>}</section>;
}
