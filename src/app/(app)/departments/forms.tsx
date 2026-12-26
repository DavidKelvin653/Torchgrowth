"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

type Person = { key: string; name: string; role: string };
type Dept = { id?: string; name: string; icon: string; goal: string; measures: string[]; members: string[]; notes: string; everyHours: number; monthlyTokens: number; monthlyCostUsd: number | null };
const EMPTY: Dept = { name: "", icon: "🏢", goal: "", measures: [], members: [], notes: "", everyHours: 24, monthlyTokens: 1_500_000, monthlyCostUsd: null };
const RHYTHM: [number, string][] = [[24, "Every day"], [72, "Every 3 days"], [168, "Every week"]], SIZE: [number, string][] = [[500_000, "Little (500,000 tokens a month)"], [1_500_000, "Normal (1.5 million)"], [5_000_000, "Much (5 million)"]];
const withOwn = (l: [number, string][], v: number, t: string): [number, string][] => (l.some(([x]) => x === v) ? l : [...l, [v, t]]);

export function DepartmentForm({ people, was }: { people: Person[]; was?: Dept }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [x, setX] = useState<Dept>(was ?? EMPTY), [measures, setM] = useState((was?.measures ?? []).join("\n")), [cost, setCost] = useState(was?.monthlyCostUsd?.toString() ?? "");
  const all = [...people, ...x.members.filter((m) => !people.some((p) => p.key === m)).map((key) => ({ key, name: "An agent that is not active", role: "" }))];
  const save = () => run(async () => { const { id, ...d } = x, r = await api<{ id: string }>("/api/departments", { body: { op: was ? "update" : "create", ...(id ? { id } : {}), department: { ...d, measures: measures.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 6), monthlyCostUsd: cost.trim() ? Number(cost) : null } } }); if (!was) router.push(`/departments?d=${r.id}`); }, { refresh: true });
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <label className="label">Name<input className="input" required minLength={2} maxLength={60} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></label>
    <label className="label">What should it reach?<textarea className="input" rows={3} required minLength={10} maxLength={2000} placeholder="Find ten shops in Lagos that could sell our gowns, and prepare the first message" value={x.goal} onChange={(e) => setX({ ...x, goal: e.target.value })} /></label>
    <details open={Boolean(was)}><summary className="cursor-pointer py-2 font-medium">More choices</summary><div className="grid gap-3 pt-2">
      <fieldset><legend className="label">Who works here (none: Torch chooses)</legend><div className="grid max-h-64 overflow-y-auto">{all.map((p) => <label key={p.key} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 shrink-0" checked={x.members.includes(p.key)} disabled={!x.members.includes(p.key) && x.members.length >= 8} onChange={(e) => setX({ ...x, members: e.target.checked ? [...x.members, p.key] : x.members.filter((m) => m !== p.key) })} /><span className="min-w-0"><b>{p.name}</b> <span className="text-muted">{p.role}</span></span></label>)}</div></fieldset>
      <label className="label">How often it works<select className="input" value={x.everyHours} onChange={(e) => setX({ ...x, everyHours: Number(e.target.value) })}>{withOwn(RHYTHM, x.everyHours, `Every ${x.everyHours} hours`).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <label className="label">How much AI it may use<select className="input" value={x.monthlyTokens} onChange={(e) => setX({ ...x, monthlyTokens: Number(e.target.value) })}>{withOwn(SIZE, x.monthlyTokens, `${x.monthlyTokens.toLocaleString("en-GB")} tokens a month`).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <label className="label">Most it may cost a month, in US dollars (optional)<input className="input" type="number" min={0} max={10000} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
      <label className="label">What counts as success (one per line, optional)<textarea className="input" rows={2} value={measures} onChange={(e) => setM(e.target.value)} /></label>
      <label className="label">Notes only for this department (optional)<textarea className="input" rows={3} maxLength={8000} placeholder="We only deliver in Lagos and Abuja" value={x.notes} onChange={(e) => setX({ ...x, notes: e.target.value })} /></label></div></details>
    <Button variant="primary" disabled={busy}>{was ? "Save changes" : "Start this department"}</Button><ErrorText error={error} /></Form>;
}
export function Starters({ list }: { list: { id: string; name: string; icon: string; goal: string; measures: string[]; members: string[]; people: string[] }[] }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return <><ul className="divide-y divide-line">{list.map((t) => <li key={t.id} className="flex flex-wrap items-center gap-3 py-3"><div className="min-w-0 flex-1 basis-56"><b>{t.icon} {t.name}</b><p className="text-sm">{t.goal}</p><p className="text-sm text-muted">{t.people.join(", ")}</p></div>
    <Button size="sm" aria-label={`Start ${t.name}`} disabled={busy} onClick={() => void run(async () => { const r = await api<{ id: string }>("/api/departments", { body: { op: "create", department: { name: t.name, icon: t.icon, goal: t.goal, measures: t.measures, members: t.members } } }); router.push(`/departments?d=${r.id}`); }, { refresh: true })}>Start</Button></li>)}</ul><ErrorText error={error} /></>;
}
export function DepartmentControls({ id, name, status, canRun }: { id: string; name: string; status: string; canRun: boolean }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), op = (body: Record<string, unknown>, away = false) => void run(async () => { await api("/api/departments", { body: { id, ...body } }); if (away) router.push("/departments"); }, { refresh: true });
  return <><div className="flex flex-wrap gap-2">{status === "active" ? <>{canRun && <Button size="sm" variant="primary" disabled={busy} onClick={() => op({ op: "run" })}>Work now</Button>}<Button size="sm" disabled={busy} onClick={() => op({ op: "status", status: "paused" })}>Pause</Button></> : <Button size="sm" variant="primary" disabled={busy} onClick={() => op({ op: "status", status: "active" })}>Go on</Button>}
    <Button size="sm" disabled={busy} onClick={() => { if (confirm(`Close ${name}? Its work stops. Its reports stay in Missions.`)) op({ op: "status", status: "archived" }, true); }}>Close department</Button></div><ErrorText error={error} /></>;
}
export function GiveTask({ id }: { id: string }) {
  const api = useApi(), { run, busy, error } = useAction(), [t, setT] = useState("");
  return <Form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/departments", { body: { op: "task", id, task: t } }); setT(""); }, { refresh: true }); }}><label className="label">Give it one task<textarea className="input" rows={2} required minLength={10} maxLength={4000} value={t} onChange={(e) => setT(e.target.value)} /></label><div><Button size="sm" disabled={busy}>Give task</Button></div><ErrorText error={error} /></Form>;
}
