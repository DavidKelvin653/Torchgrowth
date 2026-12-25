"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const SPEC = [["scout", "Scout"], ["creative", "Creative"], ["boost", "Boost"], ["tracker", "Tracker"], ["publisher", "Publisher"], ["guardian", "Guardian"]] as const;

export function NewMission() {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ objective: "", metrics: "", agents: [] as string[], maxTasks: 6, maxTokens: 60000, recurring: false, everyHours: 24, endsOn: "" });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const submit = () => run(async () => {
    const r = await api<{ id: string }>("/api/missions", { body: {
      objective: f.objective, successMetrics: f.metrics.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 6), agents: f.agents, maxTasks: f.maxTasks, maxTokensPerRun: f.maxTokens,
      everyHours: f.recurring ? f.everyHours : null, endsAt: f.endsOn ? new Date(`${f.endsOn}T23:59:00`).toISOString() : null,
    } });
    router.push(`/missions?m=${r.id}`);
  }, { refresh: true });
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="label">Objective<textarea className="input !min-h-[90px]" required minLength={10} maxLength={4000} value={f.objective} onChange={(e) => set({ objective: e.target.value })} placeholder="Grow my Instagram and YouTube audience for 30 days and increase product sales" /></label>
      <label className="label">Success metrics (one per line, optional)<textarea className="input !min-h-[64px]" value={f.metrics} onChange={(e) => set({ metrics: e.target.value })} placeholder={"More Reel views than last month\nTracked-link sales"} /></label>
      <fieldset><legend className="label">Specialists (none selected = Commander chooses)</legend>
        <div className="flex flex-wrap gap-1.5">{SPEC.map(([k, l]) => { const on = f.agents.includes(k); return (
          <button key={k} type="button" aria-pressed={on} onClick={() => set({ agents: on ? f.agents.filter((x) => x !== k) : [...f.agents, k] })} className={`min-h-9 rounded-full border px-3 text-xs font-semibold ${on ? "border-ember bg-ember/15 text-ember" : "border-line text-muted"}`}>{l}</button>); })}</div>
      </fieldset>
      <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
        <label className="label">Max tasks per run<input className="input" type="number" min={1} max={12} value={f.maxTasks} onChange={(e) => set({ maxTasks: Number(e.target.value) })} /></label>
        <label className="label">Max tokens per run<input className="input" type="number" min={1000} step={1000} value={f.maxTokens} onChange={(e) => set({ maxTokens: Number(e.target.value) })} /></label>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.recurring} onChange={(e) => set({ recurring: e.target.checked })} /> Repeat automatically (autonomous mode)</label>
      {f.recurring && <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
        <label className="label">Every (hours)<input className="input" type="number" min={6} max={720} value={f.everyHours} onChange={(e) => set({ everyHours: Number(e.target.value) })} /></label>
        <label className="label">Until (optional)<input className="input" type="date" value={f.endsOn} onChange={(e) => set({ endsOn: e.target.value })} /></label>
      </div>}
      <p className="text-xs text-muted">Results are not guaranteed: agents report measured outcomes only. AI usage counts against your AI Engine budgets.</p>
      <Button variant="primary" className="w-full" disabled={busy || f.objective.trim().length < 10}>Start mission</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function MissionControls({ id, status, waiting }: { id: string; status: string; waiting: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const act = (action: string) => run(() => api(`/api/missions/${id}`, { body: { action } }));
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {["planning", "active"].includes(status) && <Button size="sm" disabled={busy} onClick={() => act("pause")}>Pause</Button>}
        {status === "paused" && <Button size="sm" variant="primary" disabled={busy} onClick={() => act("resume")}>Resume</Button>}
        {(["completed", "failed"].includes(status) || (status === "active" && waiting)) && <Button size="sm" disabled={busy} onClick={() => act("run_now")}>Run again now</Button>}
        {!["completed", "cancelled"].includes(status) && <Button size="sm" disabled={busy} onClick={() => { if (confirm("Cancel this mission? Pending tasks will be skipped.")) void act("cancel"); }}>Cancel mission</Button>}
      </div>
      <ErrorText error={error} />
    </div>
  );
}
