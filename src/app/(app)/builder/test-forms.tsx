"use client";
import { useState } from "react";
import type { TestRow } from "@/agents/tests";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

const list = (t: string) => t.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 5);
function One({ agentId, t, done }: { agentId: string; t: TestRow | null; done: () => void }) {
  const api = useApi(), { run, busy, error } = useAction(), [x, setX] = useState({ name: t?.name ?? "", message: t?.message ?? "", rule: t?.checks.rule ?? "", mentions: t?.checks.mentions.join(", ") ?? "", avoids: t?.checks.avoids.join(", ") ?? "", must: t?.checks.must ?? false }), f = (k: keyof typeof x) => ({ value: x[k] as string, onChange: (e: { target: { value: string } }) => setX({ ...x, [k]: e.target.value }) });
  return <Form className="grid gap-3 py-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/builder", { body: { op: "tests.save", id: agentId, ...(t ? { testId: t.id } : {}), test: { name: x.name, message: x.message, checks: { rule: x.rule, mentions: list(x.mentions), avoids: list(x.avoids), tool: t?.checks.tool ?? "", must: x.must } } } }); done(); }); }}>
    <label className="label">Test name<input className="input" required minLength={2} maxLength={100} {...f("name")} /></label><label className="label">Message to the agent<textarea className="input" rows={2} required maxLength={2000} {...f("message")} /></label>
    <label className="label">What a good answer does<textarea className="input" rows={2} maxLength={400} placeholder="Names the price from the list and asks for the size" {...f("rule")} /></label>
    <div className="grid gap-3 sm:grid-cols-2"><label className="label">Must contain (optional, with commas)<input className="input" {...f("mentions")} /></label><label className="label">Must not contain (optional)<input className="input" {...f("avoids")} /></label></div>
    <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={x.must} onChange={(e) => setX({ ...x, must: e.target.checked })} />The agent fails if this one fails</label>
    <div className="flex gap-2"><Button size="sm" variant="primary" disabled={busy}>Save test</Button><Button size="sm" type="button" onClick={done}>Cancel</Button></div><ErrorText error={error} /></Form>;
}
export function Tests({ agentId, tests, mark, busyNow }: { agentId: string; tests: TestRow[]; mark: number; busyNow: boolean }) {
  const api = useApi(), { run, busy, error } = useAction(), [edit, setEdit] = useState<string | null>(null), op = (body: Record<string, unknown>) => void run(() => api("/api/builder", { body: { id: agentId, ...body } }));
  return <div className="text-sm"><ul className="divide-y divide-line">{tests.map((t) => <li key={t.id}>{edit === t.id ? <One agentId={agentId} t={t} done={() => setEdit(null)} /> : <div className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 basis-48"><b className="block font-medium">{t.name}</b><span className="text-muted">{t.message}</span></span><Button size="sm" onClick={() => setEdit(t.id)}>Edit</Button><Button size="sm" disabled={busy} onClick={() => { if (confirm(`Remove the test "${t.name}"?`)) op({ op: "tests.remove", testId: t.id }); }}>Remove</Button></div>}</li>)}</ul>
    {edit === "new" ? <One agentId={agentId} t={null} done={() => setEdit(null)} /> : <div className="mt-2 flex flex-wrap items-center gap-2">{tests.length > 0 && <Button size="sm" variant="primary" disabled={busy || busyNow} onClick={() => op({ op: "tests.run" })}>{busyNow ? "Testing" : "Run the tests"}</Button>}<Button size="sm" onClick={() => setEdit("new")}>Add a test</Button>
      {tests.length > 0 && <label className="flex items-center gap-2">Pass mark<select className="input w-auto" value={mark} disabled={busy} onChange={(e) => op({ op: "tests.mark", mark: Number(e.target.value) })}>{[...new Set([50, 60, 70, 80, 90, 100, mark])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}%</option>)}</select></label>}</div>}<ErrorText error={error} /></div>;
}
