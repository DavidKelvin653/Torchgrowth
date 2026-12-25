"use client";
import { useState } from "react";
import { Badge, Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { Markdown } from "../_arena/markdown";

export function AddModel({ providers }: { providers: { id: string; label: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ providerId: providers[0]?.id ?? "", modelId: "", tier: "standard", vision: false, tools: true, priceIn: "", priceOut: "" });
  const num = (x: string) => (x === "" ? null : Number(x));
  return (
    <Form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      await api("/api/ai/models", { body: { providerId: f.providerId, modelId: f.modelId, tier: f.tier, vision: f.vision, tools: f.tools, priceInPerMTok: num(f.priceIn), priceOutPerMTok: num(f.priceOut) } });
      setF({ ...f, modelId: "", priceIn: "", priceOut: "" });
    }); }}>
      <label className="label">Provider<select className="input" value={f.providerId} onChange={(e) => setF({ ...f, providerId: e.target.value })}>{providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      <label className="label">Model ID<input className="input" required value={f.modelId} onChange={(e) => setF({ ...f, modelId: e.target.value.trim() })} placeholder="exact ID from the provider" /></label>
      <label className="label">Tier<select className="input" value={f.tier} onChange={(e) => setF({ ...f, tier: e.target.value })}><option value="light">Light (routine)</option><option value="standard">Standard</option><option value="strong">Strong (planning)</option></select></label>
      <div className="flex flex-col justify-end gap-1 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.vision} onChange={(e) => setF({ ...f, vision: e.target.checked })} /> Reads images</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.tools} onChange={(e) => setF({ ...f, tools: e.target.checked })} /> Supports tools</label>
      </div>
      <label className="label">Input $/1M tokens (optional)<input className="input" inputMode="decimal" value={f.priceIn} onChange={(e) => setF({ ...f, priceIn: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      <label className="label">Output $/1M tokens (optional)<input className="input" inputMode="decimal" value={f.priceOut} onChange={(e) => setF({ ...f, priceOut: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      <div className="flex items-end sm:col-span-2"><Button variant="primary" disabled={busy || !f.modelId || !f.providerId}>Add model</Button></div>
      <div className="sm:col-span-2 lg:col-span-4"><ErrorText error={error} /></div>
    </Form>
  );
}

export function DeleteModel({ id }: { id: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <button type="button" disabled={busy} aria-label="Remove model" className="grid size-6 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg" onClick={() => run(() => api(`/api/ai/models/${id}`, { method: "DELETE" }))}>×</button>;
}

export function AgentModel({ agent, value, options }: { agent: string; value: string | null; options: { ref: string; label: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <label className="mt-2 flex items-center gap-1.5 text-xs text-muted">Model
      <select className="input !h-8 !min-h-8 min-w-0 flex-1 !py-0 text-xs" value={value ?? ""} disabled={busy} onChange={(e) => run(() => api(`/api/agents/${agent}`, { method: "PATCH", body: { modelRef: e.target.value || null } }))}>
        <option value="">Automatic (cheapest capable)</option>
        {options.map((o) => <option key={o.ref} value={o.ref}>{o.label}</option>)}
        {value && !options.some((o) => o.ref === value) && <option value={value}>Unavailable model (will fail)</option>}
      </select>
      <ErrorText error={error} />
    </label>
  );
}

export function BuiltinToggle({ allow }: { allow: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="mt-2">
      <Button size="sm" disabled={busy} onClick={() => run(() => api("/api/ai/builtin", { method: "PUT", body: { allow: !allow } }))}>{allow ? "Stop using built-in models" : "Use built-in models in this workspace"}</Button>
      <ErrorText error={error} />
    </div>
  );
}

type Result = { ref: string; label: string; ok: boolean; text?: string; model?: string; inputTokens?: number; outputTokens?: number; costUsd?: number | null; error?: string };
export function CompareModels({ options }: { options: { ref: string; label: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [prompt, setPrompt] = useState("");
  const [refs, setRefs] = useState<string[]>(options.slice(0, 2).map((o) => o.ref));
  const [results, setResults] = useState<Result[]>([]);
  return (
    <div className="space-y-2">
      <label className="label">Prompt<textarea className="input !min-h-[80px]" maxLength={4000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Write a LinkedIn hook about cash flow for small businesses" /></label>
      <fieldset className="flex flex-wrap gap-1.5" aria-label="Models to compare">{options.map((o) => { const on = refs.includes(o.ref); return (
        <button key={o.ref} type="button" aria-pressed={on} disabled={!on && refs.length >= 3} onClick={() => setRefs(on ? refs.filter((r) => r !== o.ref) : [...refs, o.ref])}
          className={`max-w-full truncate rounded-full border px-2.5 py-1 text-xs disabled:opacity-40 ${on ? "border-ember text-ember" : "border-line text-muted"}`}>{o.label}</button>); })}</fieldset>
      <Button size="sm" variant="primary" disabled={busy || prompt.trim().length < 3 || refs.length < 2} onClick={() => run(async () => setResults((await api<{ results: Result[] }>("/api/ai/compare", { body: { prompt, modelRefs: refs } })).results), { refresh: false })}>{busy ? "Comparing…" : "Compare"}</Button>
      <ErrorText error={error} />
      {results.length > 0 && <div className="grid gap-2 md:grid-cols-2">{results.map((r) => (
        <div key={r.ref} className="min-w-0 rounded-[12px] border border-line p-3 text-sm">
          <p className="mb-1 flex flex-wrap items-center gap-2 text-xs"><b className="truncate">{r.label}</b>{r.ok ? <Badge tone="ok">{(r.inputTokens ?? 0) + (r.outputTokens ?? 0)} tokens{r.costUsd ? ` · $${r.costUsd.toFixed(4)}` : ""}</Badge> : <Badge tone="bad">failed</Badge>}</p>
          {r.ok ? <Markdown text={r.text ?? ""} /> : <p className="text-bad">{r.error}</p>}
        </div>
      ))}</div>}
    </div>
  );
}
