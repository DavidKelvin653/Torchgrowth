"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const VARIABLES = [["angle", "Content angle"], ["caption", "Caption"], ["hook", "Opening hook"], ["cta", "Call to action"], ["thumbnail", "Thumbnail / cover"], ["format", "Format"], ["posting_time", "Posting time"]] as const;
const METRICS = [["engagement_rate", "Engagement rate"], ["click_rate", "Click rate (tracked links)"], ["views", "Views (directional)"], ["avg_view_pct", "Average % viewed (YouTube, directional)"]] as const;
type P = { id: string; status: string; provider: string; caption: string; created: string };

export function NewExperiment({ posts }: { posts: P[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ name: "", hypothesis: "", variable: "hook", metric: "engagement_rate", minExposure: 300, maturityHours: 72 });
  const [arms, setArms] = useState<Record<string, string>>({});
  const chosen = Object.entries(arms).filter(([, a]) => a);
  const provider = chosen.length ? posts.find((p) => p.id === chosen[0]![0])?.provider : null;
  const valid = f.name.trim().length >= 2 && f.hypothesis.trim().length >= 5 && new Set(chosen.map(([, a]) => a)).size >= 2;
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      await api("/api/experiments", { body: { ...f, posts: chosen.map(([postId, arm]) => ({ postId, arm })) } });
      setArms({}); setF({ ...f, name: "", hypothesis: "" });
    }); }}>
      <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        <label className="label">Name<input className="input" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Question hook vs statement hook" /></label>
        <label className="label">What changes between arms<select className="input" value={f.variable} onChange={(e) => setF({ ...f, variable: e.target.value })}>{VARIABLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="label sm:col-span-2">Hypothesis<input className="input" maxLength={600} value={f.hypothesis} onChange={(e) => setF({ ...f, hypothesis: e.target.value })} placeholder="Opening with a question earns more comments than a statement" /></label>
        <label className="label">Success metric<select className="input" value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value })}>{METRICS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="label">Min. exposure / arm<input className="input" type="number" min={0} value={f.minExposure} onChange={(e) => setF({ ...f, minExposure: Number(e.target.value) })} /></label>
          <label className="label">Wait (hours)<input className="input" type="number" min={1} max={720} value={f.maturityHours} onChange={(e) => setF({ ...f, maturityHours: Number(e.target.value) })} /></label>
        </div>
      </div>
      <fieldset className="min-w-0"><legend className="label">Posts and arms{provider ? ` (${provider} only)` : ""}</legend>
        <ul className="max-h-72 space-y-1.5 overflow-y-auto">{posts.map((p) => {
          const off = Boolean(provider && p.provider !== provider);
          return (
            <li key={p.id} className={`flex min-w-0 items-center gap-2 rounded-[10px] border border-line p-2 text-sm ${off ? "opacity-40" : ""}`}>
              <select aria-label={`Arm for post ${p.caption || p.id}`} className="input !h-9 !min-h-9 !w-20 shrink-0 !py-0" disabled={off} value={arms[p.id] ?? ""} onChange={(e) => setArms({ ...arms, [p.id]: e.target.value })}>
                <option value="">–</option>{["A", "B", "C", "D"].map((a) => <option key={a} value={a}>{a}</option>)}</select>
              <span className="min-w-0 flex-1 truncate">{p.caption || "(no caption)"}</span>
              <span className="shrink-0 text-xs text-muted">{p.provider} · {p.status.toLowerCase().replace(/_/g, " ")}</span>
            </li>
          );
        })}</ul>
      </fieldset>
      <Button variant="primary" disabled={busy || !valid}>Start experiment</Button>
      <p className="text-xs text-muted">Nothing is approved, scheduled or published by starting an experiment.</p>
      <ErrorText error={error} />
    </Form>
  );
}

export function ExperimentActions({ id }: { id: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/experiments/${id}`, { body: { action: "evaluate" } }))}>Check results now</Button>
      <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm("Cancel this experiment? Its posts are not changed.")) void run(() => api(`/api/experiments/${id}`, { body: { action: "cancel" } })); }}>Cancel experiment</Button>
      <ErrorText error={error} />
    </div>
  );
}
