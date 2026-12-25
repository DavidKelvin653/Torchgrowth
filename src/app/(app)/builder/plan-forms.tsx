"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

const usePlan = () => { const api = useApi(), router = useRouter(), a = useAction(); return { ...a, router, op: <T,>(body: Record<string, unknown>) => a.run(() => api<T>("/api/builder", { body })) }; };
/** The one box where the owner says what they want. With a workflow it asks for a change to that one. */
export function PlanBox({ start = "", label = "Write a plan", workflowId }: { start?: string; label?: string; workflowId?: string }) {
  const { op, busy, error, router } = usePlan(), [t, setT] = useState(start);
  return <Form className="grid gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await op<{ id: string }>({ op: "plan.new", request: t, ...(workflowId ? { workflowId } : {}) }); if (r) router.push(`/builder?p=${r.id}`); }}>
    <label className="label">{workflowId ? "What should be different?" : "What should happen by itself?"}<textarea className="input" rows={workflowId ? 2 : 4} required minLength={15} maxLength={3000} value={t} onChange={(e) => setT(e.target.value)} placeholder={workflowId ? "Wait two days instead of one, and ask me before the last step" : "Every morning, look at orders that are late and write me a message for each customer. Ask me before anything is sent."} /></label>
    <div><Button variant="primary" disabled={busy}>{busy ? "One moment" : label}</Button></div><ErrorText error={error} /></Form>;
}
export function ThrowAway({ id }: { id: string }) {
  const { op, busy, error, router } = usePlan(); return <span><Button size="sm" disabled={busy} onClick={async () => { if (await op({ op: "plan.discard", id })) router.push("/builder"); }}>Throw away</Button><ErrorText error={error} /></span>;
}
export function CreatePlan({ id, names, change }: { id: string; names: string[]; change: boolean }) {
  const { op, busy, error } = usePlan(), [out, setOut] = useState<number[]>([]);
  return <div className="mt-8 grid gap-3">{names.length > 1 && <fieldset><legend className="label">Create these workflows</legend>{names.map((n, i) => <label key={i} className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={!out.includes(i)} onChange={(e) => setOut(e.target.checked ? out.filter((x) => x !== i) : [...out, i])} />{n}</label>)}</fieldset>}
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy} onClick={() => void op({ op: "plan.create", id, leaveOut: out })}>{busy ? "One moment" : change ? "Use this version and try it" : "Create and test it"}</Button><ThrowAway id={id} /></div><p className="text-sm text-muted">{change ? "The workflow stays off until you switch it on again." : "It stays off. Testing uses your AI model and sends nothing."}</p><ErrorText error={error} /></div>;
}
export function LaunchPlan({ id, failed, waiting }: { id: string; failed: boolean; waiting: boolean }) {
  const { op, busy, error } = usePlan(), [r, setR] = useState<{ on: string[]; off: { name: string; why: string }[] } | null>(null);
  const go = async (anyway: boolean) => { if (anyway && !confirm("It did not pass its tests. Switch it on anyway?")) return; const x = await op<{ on: string[]; off: { name: string; why: string }[] }>({ op: "plan.launch", id, anyway }); if (x) setR(x); };
  return <div className="mt-6 grid gap-2"><div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy || waiting || failed} onClick={() => void go(false)}>{waiting ? "Testing" : "Switch it on"}</Button>{failed && !waiting && <Button disabled={busy} onClick={() => void go(true)}>Switch it on anyway</Button>}</div>
    {failed && !waiting && <p className="text-sm text-warn">Open the agent to change its instructions, then test it again.</p>}{r && r.off.length > 0 && <ul role="status" className="text-sm text-warn">{r.off.map((x) => <li key={x.name}>{x.name} is still off: {x.why}</li>)}</ul>}<ErrorText error={error} /></div>;
}
