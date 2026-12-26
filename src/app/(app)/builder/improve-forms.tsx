"use client";
import { useState } from "react";
import type { Want } from "@/agents/evolve";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

export function AskImprovement({ agentId }: { agentId: string }) {
  const api = useApi(), { run, busy, error } = useAction(), [wish, setWish] = useState("");
  return <Form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/builder", { body: { op: "improve.new", id: agentId, wish } }), { refresh: true }); }}>
    <label className="label">What should it do better? (optional)<textarea className="input" rows={2} maxLength={1000} placeholder="Ask for the size before it names a price" value={wish} onChange={(e) => setWish(e.target.value)} /></label>
    <div><Button size="sm" disabled={busy}>Write a better version</Button></div><ErrorText error={error} /></Form>;
}
export function Decide({ agentId, id, wants }: { agentId: string; id: string; wants: Want[] }) {
  const api = useApi(), { run, busy, error } = useAction(), [grant, setGrant] = useState<string[]>([]), op = (body: Record<string, unknown>) => void run(() => api("/api/builder", { body: { id: agentId, improvementId: id, ...body } }), { refresh: true });
  return <div className="grid gap-2">{wants.length > 0 && <fieldset><legend className="font-semibold">It asks for more. You decide.</legend>{wants.map((w) => <label key={w.id} className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={grant.includes(w.id)} onChange={(e) => setGrant(e.target.checked ? [...grant, w.id] : grant.filter((g) => g !== w.id))} /><span><b>{w.title}</b> <span className="text-muted">{w.why}</span></span></label>)}{grant.length > 0 && <p className="text-muted">This was not part of the comparison, so the tests run again afterwards.</p>}</fieldset>}
    <div className="flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => op({ op: "improve.apply", grant })}>Use the new version</Button><Button size="sm" disabled={busy} onClick={() => op({ op: "improve.discard" })}>Keep the old one</Button></div><ErrorText error={error} /></div>;
}
export function Feedback({ runId, value }: { runId: string; value: number | null }) {
  const api = useApi(), { run, busy, error } = useAction(), [note, setNote] = useState<string | null>(null), send = (good: boolean, n = "") => void run(async () => { await api("/api/builder", { body: { op: "feedback", runId, good, note: n } }); setNote(null); }, { refresh: true });
  return <div className="mt-1 text-sm"><div className="flex flex-wrap items-center gap-2"><Button size="sm" aria-pressed={value === 1} variant={value === 1 ? "primary" : undefined} disabled={busy} onClick={() => send(true)}>Good answer</Button><Button size="sm" aria-pressed={value === -1} variant={value === -1 ? "primary" : undefined} disabled={busy} onClick={() => setNote("")}>Bad answer</Button></div>
    {note !== null && <Form className="mt-2 grid gap-2" onSubmit={(e) => { e.preventDefault(); send(false, note); }}><label className="label">What was wrong? (optional)<input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label><div><Button size="sm" disabled={busy}>Save</Button></div></Form>}<ErrorText error={error} /></div>;
}
