"use client";
import { useState } from "react";
import { Check, Pencil, Trash2, X } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function Ask({ category, question, left }: { category: string; question: string; left: number }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [v, setV] = useState("");
  return (
    <Form className="mt-8 border-l-2 border-ember pl-5" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/dna", { body: { op: "save", category, statement: v } })); }}>
      <label className="block text-xl font-semibold">{question}<textarea className="input mt-3 !min-h-[76px] font-normal" maxLength={600} value={v} onChange={(e) => setV(e.target.value)} /></label>
      <div className="mt-2 flex items-center gap-3"><Button variant="primary" disabled={busy || v.trim().length < 3}>Save answer</Button><span className="text-sm text-muted">{left === 1 ? "Last question" : `${left} questions left`}</span></div><ErrorText error={error} />
    </Form>
  );
}
export function AddStatement({ categories }: { categories: { id: string; label: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ category: categories[0]!.id, statement: "" });
  return (
    <Form className="mt-10 border-t border-line pt-6" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/dna", { body: { op: "save", ...f } }); setF({ ...f, statement: "" }); }); }}>
      <h2 className="text-lg font-semibold">Add a fact</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-[200px_1fr_auto]"><select aria-label="Area" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
        <input aria-label="Fact" className="input" maxLength={600} placeholder="One clear sentence" value={f.statement} onChange={(e) => setF({ ...f, statement: e.target.value })} /><Button disabled={busy || f.statement.trim().length < 3}>Add</Button></div><ErrorText error={error} />
    </Form>
  );
}
export function StatementRow({ s }: { s: { id: string; statement: string; label: string; certainty: string; evidence: string | null } }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [edit, setEdit] = useState<string | null>(null);
  const go = (decision: string, statement?: string) => run(async () => { await api("/api/dna", { body: { op: "decide", id: s.id, decision, ...(statement ? { statement } : {}) } }); setEdit(null); });
  const icon = "grid size-10 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg";
  const open = s.certainty !== "verified";
  return (
    <li className={open ? "py-4" : ""}>
      {edit !== null ? <Form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void go("verify", edit); }}><input autoFocus aria-label="Edit fact" className="input min-w-0 flex-1 basis-60" maxLength={600} value={edit} onChange={(e) => setEdit(e.target.value)} /><Button size="sm" variant="primary" disabled={busy || edit.trim().length < 3}>Save</Button><Button size="sm" type="button" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button></Form> : (
        <div className="flex items-start gap-2"><div className="min-w-0 flex-1">{open && <p className="mb-1 flex items-center gap-2 text-sm text-muted"><Badge tone={s.certainty === "inferred" ? "info" : "warn"}>{s.certainty}</Badge>{s.label}</p>}<p>{s.statement}</p>{s.evidence && <p className="mt-0.5 text-sm text-muted">Evidence: {s.evidence}</p>}</div>
          {open && <button className={icon} disabled={busy} aria-label="Confirm" title="Confirm" onClick={() => void go("verify")}><Check size={18} /></button>}
          <button className={icon} disabled={busy} aria-label="Edit" title="Edit" onClick={() => setEdit(s.statement)}><Pencil size={16} /></button>
          <button className={icon} disabled={busy} aria-label={open ? "Not true" : "Delete"} title={open ? "Not true" : "Delete"} onClick={() => { if (open || confirm("Delete this fact?")) void go(open ? "reject" : "delete"); }}>{open ? <X size={18} /> : <Trash2 size={16} />}</button></div>)}
      <ErrorText error={error} />
    </li>
  );
}
export function ExportDna() {
  const api = useApi();
  const { run, busy, error } = useAction();
  return <span><Button size="sm" disabled={busy} onClick={() => void run(async () => { const url = URL.createObjectURL(new Blob([JSON.stringify(await api("/api/dna"), null, 2)], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = "business-dna.json"; a.click(); URL.revokeObjectURL(url); }, { refresh: false })}>Export</Button><ErrorText error={error} /></span>;
}
