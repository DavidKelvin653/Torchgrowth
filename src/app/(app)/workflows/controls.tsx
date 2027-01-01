"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { DefinitionT } from "@/workflows/definition";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

function useOp() {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return { busy, error, router, op: <T,>(body: Record<string, unknown>) => run(() => api<T>("/api/workflows", { body })) };
}
export function Refresh({ every }: { every: number }) {
  const router = useRouter(); useEffect(() => { const t = setInterval(() => { if (!document.hidden) router.refresh(); }, every); return () => clearInterval(t); }, [router, every]); return null;
}
export function StarterButton({ name, definition }: { name: string; definition: DefinitionT }) {
  const { op, busy, error, router } = useOp();
  return <span><Button size="sm" disabled={busy} onClick={async () => { const r = await op<{ id: string }>({ op: "save", workflow: { name, definition } }); if (r) router.push(`/workflows?w=${r.id}`); }}>Use this</Button><ErrorText error={error} /></span>;
}
export function Switches({ w }: { w: { id: string; status: string; tried: boolean; version: number; versions: number[] } }) {
  const { op, busy, error, router } = useOp(), [to, setTo] = useState("");
  const attempt = async () => { const r = await op<{ runId: string }>({ op: "try", id: w.id, requestId: crypto.randomUUID() }); if (r) router.push(`/workflows?r=${r.runId}`); };
  return <div className="mt-3"><div className="flex flex-wrap items-center gap-2">
    {w.status === "active" ? <Button size="sm" disabled={busy} onClick={() => void op({ op: "status", id: w.id, status: "off" })}>Switch off</Button> : w.tried && <Button size="sm" variant="primary" disabled={busy} onClick={() => void op({ op: "status", id: w.id, status: "active" })}>Switch on</Button>}
    <Button size="sm" variant={w.tried ? "secondary" : "primary"} disabled={busy} onClick={() => void attempt()}>Try it out</Button><Button size="sm" asChild><Link href={`/workflows?edit=${w.id}`}>Change</Link></Button>
    {w.versions.length > 1 && <><select className="input w-auto" aria-label="Earlier version" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Earlier versions</option>{w.versions.filter((v) => v !== w.version).map((v) => <option key={v} value={v}>Version {v}</option>)}</select>{to && <Button size="sm" disabled={busy} onClick={() => { void op({ op: "rollback", id: w.id, version: Number(to) }); setTo(""); }}>Go back to it</Button>}</>}</div>
    {!w.tried && <p className="mt-2 text-sm text-warn">Try it out once, then you can switch it on. A try-out sends and changes nothing.</p>}{w.status === "active" && <p className="mt-2 text-sm text-muted">Switching off stops new runs. Runs that already started go on until you cancel them.</p>}<ErrorText error={error} /></div>;
}
export function BirthdaySwitch({ id, on, hash, subject, body, owner }: { id: string; on: boolean; hash: string; subject: string; body: string; owner: boolean }) {
  const { op, busy, error } = useOp();
  return <section aria-label="Birthday switch" className="mt-6 max-w-xl border-y border-line py-4"><label className="flex items-start gap-3"><input type="checkbox" role="switch" className="mt-1 size-5 shrink-0" disabled={busy || !owner} checked={on} onChange={(e) => void op({ op: "birthday", id, on: e.target.checked, hash })} /><span><span className="block font-medium">Send without asking me</span><span className="block text-sm text-muted">{on ? "Torch sends this greeting by itself, in exactly these words." : "Torch would send this greeting by itself, in exactly these words."} Only to customers who agreed to your emails.</span></span></label>
    <blockquote className="mt-3 border-l-2 border-line pl-4 text-sm"><b className="block break-words font-medium">{subject}</b><p className="mt-1 whitespace-pre-wrap break-words text-muted">{body}</p></blockquote>
    <p className="mt-3 text-sm text-muted">It asks you again when the words change, on a day with more than 100 birthdays, and for a second greeting on one day.{!owner && " Only the owner can change this switch."}</p><ErrorText error={error} /></section>;
}
export function StartNow({ id, note }: { id: string; note: boolean }) {
  const { op, busy, error, router } = useOp(), [t, setT] = useState("");
  return <div className="mt-4 grid max-w-xl gap-2">{note && <label className="label">What should it work on? (optional)<textarea className="input" rows={2} maxLength={4000} value={t} onChange={(e) => setT(e.target.value)} /></label>}
    <div><Button size="sm" disabled={busy} onClick={async () => { const r = await op<{ runId: string }>({ op: "run", id, note: t, requestId: crypto.randomUUID() }); if (r) router.push(`/workflows?r=${r.runId}`); }}>Start now</Button></div><ErrorText error={error} /></div>;
}
export function Hook({ id, has }: { id: string; has: boolean }) {
  const { op, busy, error } = useOp(), [url, setUrl] = useState("");
  return <div className="mt-4 max-w-3xl"><Button size="sm" disabled={busy} onClick={async () => { if (has && !confirm("The old address stops working at once. Make a new one?")) return; const r = await op<{ url: string }>({ op: "hook", id }); if (r) setUrl(r.url); }}>{has ? "Make a new web address" : "Create its web address"}</Button>
    {url && <div role="status" className="mt-2"><p className="text-sm">Copy it now, it is shown only once. Whoever has it can start this workflow, so treat it like a password.</p><code className="block break-all text-sm">{url}</code></div>}<ErrorText error={error} /></div>;
}
export function RunControls({ id, status }: { id: string; status: string }) {
  const { op, busy, error } = useOp(), open = ["running", "waiting"].includes(status); if (!open && status !== "paused") return null;
  return <div className="mt-3 flex flex-wrap gap-2">{open ? <Button size="sm" disabled={busy} onClick={() => void op({ op: "pause", id })}>Pause</Button> : <Button size="sm" variant="primary" disabled={busy} onClick={() => void op({ op: "resume", id })}>Go on</Button>}<Button size="sm" disabled={busy} onClick={() => { if (confirm("Cancel this run? What it already did stays done.")) void op({ op: "cancel", id }); }}>Cancel the run</Button><ErrorText error={error} /></div>;
}
export type Question = { id: string; runId: string; name: string; title: string; unclear: boolean; question: string | null };
function One({ x }: { x: Question }) {
  const { op, busy, error } = useOp(), [note, setNote] = useState(""), say = (answer: string) => void op({ op: "answer", id: x.id, answer, note }), fix = (what: string) => void op({ op: "resolve", id: x.id, what });
  return <li className="py-3"><p className="text-sm text-muted"><Link href={`/workflows?r=${x.runId}`} className="text-ember">{x.name}</Link> asks</p>
    {x.unclear ? <><p>Torch stopped in the middle of <b className="font-medium">{x.title}</b>. Look whether it happened, then choose.</p><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => fix("happened")}>It happened</Button><Button size="sm" disabled={busy} onClick={() => fix("again")}>It did not, do it</Button><Button size="sm" disabled={busy} onClick={() => fix("stop")}>Stop the run</Button></div></>
      : <><p className="whitespace-pre-wrap break-words">{x.question}</p><label className="label mt-2">Note (optional)<input className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => say("yes")}>Yes</Button><Button size="sm" disabled={busy} onClick={() => say("no")}>No</Button></div></>}<ErrorText error={error} /></li>;
}
export function Questions({ items }: { items: Question[] }) {
  return items.length ? <section aria-label="Your workflows ask" className="mb-6 mt-4 max-w-3xl"><h2 className="text-xl font-semibold">Your workflows ask</h2><ul className="divide-y divide-line">{items.map((x) => <One key={x.id} x={x} />)}</ul></section> : null;
}
