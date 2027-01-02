"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

function useSeo() { const api = useApi(); const a = useAction(); return { ...a, op: (op: string, b: Record<string, unknown>) => a.run(() => api("/api/seo", { body: { op, ...b } })) }; }

export function AddSite() {
  const { op, busy, error } = useSeo();
  const [url, setUrl] = useState(""); const [own, setOwn] = useState(false);
  return <Form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); void op("site.add", { site: { url, confirmedOwner: own } }); }}>
    <label className="label">Website address<input className="input" type="url" required placeholder="https://yourbrand.com" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
    <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={own} onChange={(e) => setOwn(e.target.checked)} />I own or manage this website.</label>
    <Button disabled={busy || !own}>Add website</Button><ErrorText error={error} /></Form>;
}
export function AuditButton({ siteId }: { siteId: string }) {
  const { op, busy, error } = useSeo();
  const [path, setPath] = useState("/");
  return <span className="flex items-center gap-1"><input className="input !h-8 !min-h-8 !w-28 !py-0 text-xs" aria-label="Page path" value={path} onChange={(e) => setPath(e.target.value)} /><Button size="sm" disabled={busy} onClick={() => op("audit", { siteId, path })}>{busy ? "Auditing…" : "Audit"}</Button><ErrorText error={error} /></span>;
}
export function ImportCsv() {
  const { op, busy, error } = useSeo();
  const [csv, setCsv] = useState(""); const [end, setEnd] = useState(new Date().toISOString().slice(0, 10)); const [name, setName] = useState("");
  return <Form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); void op("import", { csv, periodEnd: end }); }}>
    <label className="label">Queries.csv<input className="input" type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setName(f.name); setCsv(await f.text()); } }} /></label>
    <label className="label">Last day of the exported period<input className="input" type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
    <Button disabled={busy || !csv}>Import {name}</Button><ErrorText error={error} /></Form>;
}
export function TaskStatus({ id }: { id: string }) {
  const { op, busy } = useSeo();
  return <span className="mt-1.5 flex gap-1"><Button size="sm" disabled={busy} onClick={() => op("task.status", { id, status: "done" })}>Done</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => op("task.status", { id, status: "dismissed" })}>Dismiss</Button></span>;
}
export function AddPhrase() {
  const api = useApi(), { run, busy, error } = useAction(), [t, setT] = useState("");
  return <Form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/growth", { body: { op: "phrase.add", phrase: t } }); setT(""); }); }}><label className="min-w-0 flex-1 basis-60"><span className="label">Keyword</span><input className="input" required minLength={2} maxLength={100} value={t} onChange={(e) => setT(e.target.value)} placeholder="real estate in lagos" /></label><Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Track it"}</Button><ErrorText error={error} /></Form>;
}
