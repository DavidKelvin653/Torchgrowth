"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

type Pick = Record<string, string>;
function useOp(path = "/api/templates") {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  const op = async <T = unknown,>(body: Record<string, unknown>, then?: (r: T) => void) => run(async () => { const r = await api<T>(path, { body }); then?.(r); }, { refresh: true });
  return { op, busy, error, router };
}
const Tick = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) => <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={on} onChange={(e) => set(e.target.checked)} /><span>{children}</span></label>;
const Choose = ({ label, value, set, from }: { label: string; value: string; set: (v: string) => void; from: Pick }) => <label className="label">{label}<select className="input" value={value} onChange={(e) => set(e.target.value)}>{Object.entries(from).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>;

export function AddTemplate({ id, fingerprint, asks }: { id: string; fingerprint: string; asks: boolean }) {
  const { op, busy, error, router } = useOp();
  return <div className="mt-6 grid gap-2"><div><Button variant="primary" disabled={busy} onClick={() => void op<{ planId: string }>({ op: "add", id, fingerprint, agreed: true }, (r) => router.push(`/builder?p=${r.planId}`))}>{busy ? "One moment" : "Allow this and add it"}</Button></div>
    <p className="text-sm text-muted">It arrives switched off, and Torch tests it with your AI model.{asks ? " Later it still asks you each time." : ""}</p><ErrorText error={error} /></div>;
}
export function Report({ id, reasons }: { id: string; reasons: Pick }) {
  const { op, busy, error } = useOp(), [reason, setReason] = useState(Object.keys(reasons)[0]!), [details, setDetails] = useState(""), [sent, setSent] = useState(false);
  if (sent) return <p role="status" className="mt-6 text-sm text-ok">Thank you. The owner of this Torch will look at it.</p>;
  return <details className="mt-6 text-sm"><summary className="cursor-pointer py-2 text-muted">Something is wrong with it</summary><Form className="grid max-w-xl gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "report", id, reason, details }, () => setSent(true)); }}>
    <Choose label="What is wrong?" value={reason} set={setReason} from={reasons} /><label className="label">More about it (optional)<textarea className="input" rows={2} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} /></label><div><Button disabled={busy}>Report it</Button></div><ErrorText error={error} /></Form></details>;
}
export function ShareForm({ source, fingerprint, start, categories, boss, again }: { source: string; fingerprint: string; start: { title: string; summary: string; author: string; category: string }; categories: Pick; boss: boolean; again: boolean }) {
  const { op, busy, error, router } = useOp(), [x, setX] = useState({ ...start, changes: "" }), [read, setRead] = useState(false), on = (k: keyof typeof x) => (e: { target: { value: string } }) => setX({ ...x, [k]: e.target.value });
  return <Form className="mt-8 grid max-w-xl gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "share", source, fingerprint, ...x, confirmed: read }, () => router.push("/templates?v=mine")); }}>
    <label className="label">Name<input className="input" required minLength={3} maxLength={80} value={x.title} onChange={on("title")} /></label>
    <label className="label">What it does, in a sentence or two<textarea className="input" required minLength={10} maxLength={400} rows={3} value={x.summary} onChange={on("summary")} /></label>
    <Choose label="Kind of work" value={x.category} set={(v) => setX({ ...x, category: v })} from={categories} />
    <label className="label">Your public name<input className="input" required minLength={2} maxLength={60} value={x.author} onChange={on("author")} /></label>
    {again && <label className="label">What is new?<input className="input" maxLength={400} value={x.changes} onChange={on("changes")} /></label>}
    <Tick on={read} set={setRead}>I read what will be shared, and nothing in it is private</Tick>
    <div><Button variant="primary" disabled={busy || !read}>{busy ? "One moment" : boss ? "Share it now" : "Send it for review"}</Button></div>
    <p className="text-sm text-muted">{boss ? "Every business on this Torch can then add a copy." : "The owner of this Torch reads it first. Then every business here can add a copy."} It is free.</p><ErrorText error={error} /></Form>;
}
export function Withdraw({ id }: { id: string }) {
  const { op, busy, error } = useOp(); return <span><Button size="sm" disabled={busy} onClick={() => { if (confirm("Take it back? Nobody can add it any more. Copies that others already have stay.")) void op({ op: "withdraw", id }); }}>Take it back</Button><ErrorText error={error} /></span>;
}
export function TakeUpdate({ id, fingerprint, tools }: { id: string; fingerprint: string; tools: { id: string; title: string; group: "reads" | "prepares" | "asks" }[] }) {
  const { op, busy, error, router } = useOp(), [give, setGive] = useState<string[]>([]), [skipped, setSkipped] = useState<string[] | null>(null), how = { reads: "looks something up", prepares: "prepares a draft", asks: "asks you each time" };
  if (skipped) return <p role="status" className="mt-6">The new version is in place, but these parts did not fit: {skipped.join(", ")}.</p>;
  return <div className="mt-6 grid gap-3">{tools.length > 0 && <fieldset><legend className="font-medium">It wants to use more. Tick what you allow.</legend>{tools.map((t) => <Tick key={t.id} on={give.includes(t.id)} set={(v) => setGive(v ? [...give, t.id] : give.filter((g) => g !== t.id))}>{t.title}<span className="text-muted">: {how[t.group]}</span></Tick>)}</fieldset>}
    <div><Button variant="primary" disabled={busy} onClick={() => void op<{ agentId: string | null; workflowId: string | null; skipped: string[] }>({ op: "update", id, fingerprint, grant: give }, (r) => { if (r.skipped.length) setSkipped(r.skipped); else router.push(r.agentId ? `/builder?a=${r.agentId}` : `/workflows?w=${r.workflowId}`); })}>{busy ? "One moment" : "Use the new version"}</Button></div>
    <p className="text-sm text-muted">It is switched off until you switch it on again. Your own limits stay, and you can go back.</p><ErrorText error={error} /></div>;
}
export function Decide({ versionId, fingerprint }: { versionId: string; fingerprint: string }) {
  const { op, busy, error } = useOp("/api/templates/review"), [no, setNo] = useState(false), [reason, setReason] = useState(""), send = (ok: boolean) => void op({ op: "review", versionId, fingerprint, ok, reason });
  return <div className="mt-4 grid max-w-xl gap-2">{no ? <><label className="label">What has to change?<textarea className="input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label><div className="flex gap-2"><Button size="sm" variant="primary" disabled={busy || reason.trim().length < 5} onClick={() => send(false)}>Send it back</Button><Button size="sm" onClick={() => setNo(false)}>Cancel</Button></div></>
    : <div className="flex gap-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => send(true)}>Accept</Button><Button size="sm" disabled={busy} onClick={() => setNo(true)}>Send back</Button></div>}<ErrorText error={error} /></div>;
}
export function Block({ id }: { id: string }) {
  const { op, busy, error } = useOp("/api/templates/review"), [open, setOpen] = useState(false), [reason, setReason] = useState(""), [stop, setStop] = useState(false);
  if (!open) return <div className="mt-3 flex gap-2"><Button size="sm" variant="danger" onClick={() => setOpen(true)}>Block it</Button><Button size="sm" disabled={busy} onClick={() => void op({ op: "reports.close", id })}>It is fine</Button><ErrorText error={error} /></div>;
  return <div className="mt-3 grid max-w-xl gap-2"><label className="label">Why? The author and everyone who added it can read this.<textarea className="input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    <Tick on={stop} set={setStop}>Also switch off every copy, because it is dangerous</Tick><div className="flex gap-2"><Button size="sm" variant="danger" disabled={busy || reason.trim().length < 5} onClick={() => void op({ op: "block", id, reason, stopCopies: stop })}>Block it</Button><Button size="sm" onClick={() => setOpen(false)}>Cancel</Button></div><ErrorText error={error} /></div>;
}
/** The package as a file, for another Torch. */
export function Download({ doc, name }: { doc: unknown; name: string }) {
  return <Button size="sm" onClick={() => { const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" })), a = document.createElement("a"); a.href = url; a.download = `${name}.torch-template.json`; a.click(); URL.revokeObjectURL(url); }}>Download it as a file</Button>;
}
