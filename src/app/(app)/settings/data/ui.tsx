"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

type Rules = { on: boolean; files: number | null; chats: number | null; people: number | null };
type Counts = { files: number; chats: number; people: number };
const L = "label !mb-0", IN = "input mt-1.5";
const ROWS: { key: keyof Counts; label: string; months: number[]; one: string; many: string }[] = [
  { key: "files", label: "Pictures and voice notes from customers", months: [6, 12, 24], one: "file", many: "files" },
  { key: "chats", label: "Old messages", months: [12, 24, 36], one: "message", many: "messages" },
  { key: "people", label: "People who never bought", months: [24, 36, 60], one: "person", many: "people" },
];
const years = (m: number) => (m % 12 ? `${m} months` : m === 12 ? "1 year" : `${m / 12} years`);
function useOp(path: string) { const api = useApi(), a = useAction(); return { ...a, op: <T = object,>(op: string, body: object = {}, refresh = true) => a.run(() => api<T>(path, { body: { op, ...body } }), { refresh }) }; }

export function CleanUp({ value, counts }: { value: Rules; counts: Counts }) {
  const { op, busy, error } = useOp("/api/privacy"), [r, setR] = useState(value), [n, setN] = useState<Counts | null>(counts), [saved, setSaved] = useState(false), changed = ROWS.some((x) => r[x.key] !== value[x.key]);
  const set = (o: Partial<Rules>) => { const next = { ...r, ...o }; setR(next); setSaved(false); setN(null); void op<Counts>("preview", { rules: { ...next, on: false } }, false).then((c) => { if (c) setN(c); }); };
  const save = (on: boolean) => { if (on && !confirm("What the clean-up removes cannot come back. It starts in 7 days, and you can switch it off before that. Go on?")) return; void op("rules", { rules: { ...r, on } }).then((x) => { if (x) { setR({ ...r, on }); setSaved(true); } }); };
  return <Form className="mt-4 grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); save(true); }}>{ROWS.map((x) => <div key={x.key}><label className={L}>{x.label}<select className={IN} value={r[x.key] ?? 0} onChange={(e) => set({ [x.key]: Number(e.target.value) || null })}>{[...new Set([...x.months, ...(r[x.key] ? [r[x.key]!] : [])])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>Remove after {years(m)}</option>)}<option value={0}>Keep</option></select></label>
      <p className="mt-1 text-sm text-muted">{!r[x.key] ? "Nothing is removed." : n ? n[x.key] ? `${n[x.key].toLocaleString("en")} ${n[x.key] === 1 ? x.one : x.many} would go now.` : "Nothing is that old yet." : "Counting…"}</p></div>)}
    <div className="flex flex-wrap items-center gap-3">{(!value.on || changed) && <Button variant="primary" disabled={busy}>{value.on ? "Save new times" : "Switch on clean-up"}</Button>}{value.on && <Button type="button" disabled={busy} onClick={() => save(false)}>Switch off</Button>}{saved && <span role="status" className="text-sm text-muted">Saved</span>}</div><ErrorText error={error} /></Form>;
}
export function TorchAbout() {
  const { op, busy, error } = useOp("/api/system/privacy"), [f, setF] = useState({ company: "", contact: "", hosting: "" }), [body, setBody] = useState<string | null>(null), [copied, setCopied] = useState(false);
  const F = (k: keyof typeof f, label: string, placeholder: string) => <label className={L}>{label}<input className={IN} required maxLength={200} placeholder={placeholder} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return <details className="mt-3"><summary className="flex min-h-12 cursor-pointer items-center font-medium">Prepare a draft for your adviser</summary><Form className="grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); void op<{ body: string }>("draft", { about: f }, false).then((r) => { if (r) { setBody(r.body); setCopied(false); } }); }}>{F("company", "Who runs Torch (company or person)", "Your company name")}{F("contact", "Where people can reach you", "privacy@yourcompany.com")}{F("hosting", "Whose servers it runs on, and where", "Railway, United States")}<div><Button disabled={busy}>Write the draft</Button></div><ErrorText error={error} /></Form>
    {body && <div className="mt-4"><label className={L}>Draft, not checked by an adviser yet<textarea className={`${IN} text-sm`} rows={14} readOnly value={body} /></label><Button className="mt-2" onClick={() => void navigator.clipboard.writeText(body).then(() => setCopied(true)).catch(() => undefined)}>{copied ? "Copied" : "Copy the draft"}</Button></div>}</details>;
}
export function NoticeForm({ path, published, contact, body, open, adviser, url }: { path: string; published: boolean; contact: string; body: string; open: boolean; adviser?: boolean; url: string }) {
  const { op, busy, error } = useOp(path), [f, setF] = useState({ contact, body, readBy: "", sure: false }), [copied, setCopied] = useState(false), HOLE = "[your phone number or email]";
  // The draft names the contact twice at most, so what is typed goes in by itself.
  const reach = (v: string) => setF((x) => ({ ...x, contact: v, body: adviser ? x.body : x.body.replace(new RegExp(`(\\n# Contact\\n[^\\n]*, )(${(x.contact || HOLE).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})$`), (_, a: string) => `${a}${v || HOLE}`) }));
  return <div className="mt-3">{published && <div className="flex flex-wrap gap-2">{!adviser && <Button onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(() => undefined)}>{copied ? "Copied" : "Copy the link"}</Button>}<Button variant="ghost" disabled={busy} onClick={() => { if (confirm("Take this page down?")) void op("withdraw"); }}>Take it down</Button></div>}
    <details className="mt-2" open={open}><summary className="flex min-h-12 cursor-pointer items-center font-medium">{published ? "Change the text" : adviser ? "Publish the text your adviser approved" : "Read and publish"}</summary><Form className="grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); void op("publish", { notice: { contact: f.contact, body: f.body, sure: f.sure, ...(adviser ? { readBy: f.readBy } : {}) } }); }}>
      <label className={L}>Where people can reach you<input className={IN} required minLength={5} maxLength={200} placeholder="0803 000 0000 or hello@yourshop.com" value={f.contact} onChange={(e) => reach(e.target.value)} /></label>
      <label className={L}>Text<textarea className={`${IN} text-sm leading-relaxed`} required minLength={200} maxLength={20000} rows={16} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label><p className="-mt-2 text-sm text-muted">A line that starts with # is a heading. A line that starts with - is a point.</p>
      {adviser && <label className={L}>Adviser who read it<input className={IN} required minLength={3} maxLength={160} value={f.readBy} onChange={(e) => setF({ ...f, readBy: e.target.value })} /></label>}
      <label className="flex min-h-11 items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0" required checked={f.sure} onChange={(e) => setF({ ...f, sure: e.target.checked })} />{adviser ? "A qualified adviser read exactly this text and approved it" : "I read it, and it is true for my business"}</label><div><Button variant="primary" disabled={busy}>Publish</Button></div><ErrorText error={error} /></Form></details></div>;
}
