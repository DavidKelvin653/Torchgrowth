"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const KINDS: { id: string; label: string; paid: boolean; needsKey: boolean; base: string; light: string; strong: string }[] = [
  { id: "ollama", label: "Ollama (self-hosted, no per-call cost)", paid: false, needsKey: false, base: "http://localhost:11434/v1", light: "e.g. llama3.2:3b", strong: "e.g. qwen2.5:14b" },
  { id: "openai", label: "OpenAI", paid: true, needsKey: true, base: "", light: "light model ID", strong: "strong model ID" },
  { id: "anthropic", label: "Anthropic Claude", paid: true, needsKey: true, base: "", light: "light model ID", strong: "strong model ID" },
  { id: "google", label: "Google Gemini", paid: true, needsKey: true, base: "", light: "light model ID", strong: "strong model ID" },
  { id: "deepseek", label: "DeepSeek", paid: true, needsKey: true, base: "", light: "model ID", strong: "model ID" },
  { id: "qwen", label: "Qwen (Alibaba Cloud)", paid: true, needsKey: true, base: "", light: "model ID", strong: "model ID" },
  { id: "openai_compatible", label: "Other OpenAI-compatible server", paid: true, needsKey: false, base: "https://…/v1", light: "model ID", strong: "model ID" },
];

export function AddProvider() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("ollama");
  const k = KINDS.find((x) => x.id === kind)!;
  const [f, setF] = useState({ label: "", baseUrl: "", apiKey: "", lightModel: "", strongModel: "", isPaid: false, fallbackAllowed: false, priority: 100, priceIn: "", priceOut: "" });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  if (!open) return <Button variant="primary" onClick={() => setOpen(true)}>Add a provider</Button>;
  const save = () => run(async () => {
    await api("/api/ai/providers", { body: { kind, label: f.label || k.label, baseUrl: f.baseUrl || null, apiKey: f.apiKey || undefined, lightModel: f.lightModel, strongModel: f.strongModel || f.lightModel, isPaid: f.isPaid,
      fallbackAllowed: f.fallbackAllowed, priority: f.priority, priceInPerMTok: f.priceIn === "" ? null : Number(f.priceIn), priceOutPerMTok: f.priceOut === "" ? null : Number(f.priceOut) } });
    setOpen(false);
  });
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Provider<select className="input" value={kind} onChange={(e) => { const nk = KINDS.find((x) => x.id === e.target.value)!; setKind(nk.id); set({ isPaid: nk.paid }); }}>{KINDS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <label className="label">Name<input className="input" maxLength={60} value={f.label} placeholder={k.label} onChange={(e) => set({ label: e.target.value })} /></label>
      </div>
      {(kind === "ollama" || kind === "openai_compatible" || kind === "qwen") && <label className="label">Base URL<input className="input" value={f.baseUrl} placeholder={k.base || "default for this provider"} onChange={(e) => set({ baseUrl: e.target.value })} /></label>}
      <label className="label">API key{k.needsKey ? " (required)" : " (if your server needs one)"}<input className="input" type="password" autoComplete="off" value={f.apiKey} onChange={(e) => set({ apiKey: e.target.value })} /></label>
      <p className="text-xs text-muted">Keys are encrypted on the server and never shown again. Enter them only here, never in chat.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Light model (routine tasks)<input className="input" required value={f.lightModel} placeholder={k.light} onChange={(e) => set({ lightModel: e.target.value.trim() })} /></label>
        <label className="label">Strong model (planning)<input className="input" value={f.strongModel} placeholder={k.strong} onChange={(e) => set({ strongModel: e.target.value.trim() })} /></label>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.isPaid} onChange={(e) => set({ isPaid: e.target.checked })} /> This provider bills me per use</label>
      {f.isPaid && <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Input price, USD per 1M tokens<input className="input" inputMode="decimal" value={f.priceIn} onChange={(e) => set({ priceIn: e.target.value.replace(/[^\d.]/g, "") })} /></label>
        <label className="label">Output price, USD per 1M tokens<input className="input" inputMode="decimal" value={f.priceOut} onChange={(e) => set({ priceOut: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Priority (lower = tried first)<input className="input" type="number" min={0} max={1000} value={f.priority} onChange={(e) => set({ priority: Number(e.target.value) })} /></label>
        <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.fallbackAllowed} onChange={(e) => set({ fallbackAllowed: e.target.checked })} /> Allow automatic fallback to it</label>
      </div>
      <div className="flex gap-2"><Button variant="primary" disabled={busy || !f.lightModel}>Save provider</Button><Button type="button" onClick={() => setOpen(false)}>Cancel</Button></div>
      <ErrorText error={error} />
    </Form>
  );
}

export function ProviderActions({ id, enabled, fallbackAllowed, first, isPaid }: { id: string; enabled: boolean; fallbackAllowed: boolean; first: boolean; isPaid: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [note, setNote] = useState<string | null>(null);
  const patch = (b: Record<string, unknown>) => run(() => api(`/api/ai/providers/${id}`, { method: "PATCH", body: b }));
  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => run(async () => { const r = await api<{ detail: string }>(`/api/ai/providers/${id}/check`, { method: "POST", body: {} }); setNote(r.detail); })}>Check (free)</Button>
        <Button size="sm" disabled={busy} onClick={() => patch({ enabled: !enabled })}>{enabled ? "Turn off" : "Turn on"}</Button>
        {!first && <Button size="sm" disabled={busy} onClick={() => patch({ fallbackAllowed: !fallbackAllowed })} title={isPaid ? "Fallback to a paid provider can bill you" : undefined}>{fallbackAllowed ? "Disallow fallback" : "Allow fallback"}</Button>}
        <Button size="sm" disabled={busy} onClick={() => { if (confirm("Delete this provider and its stored key?")) void run(() => api(`/api/ai/providers/${id}`, { method: "DELETE" })); }}>Delete</Button>
      </div>
      {note && <p role="status" className="mt-1 text-xs text-muted">{note}</p>}
      <ErrorText error={error} />
    </div>
  );
}

type B = { dailyTokenLimit: number; monthlyTokenLimit: number; dailyCostLimitUsd: number | null; monthlyCostLimitUsd: number | null; maxOutputTokens: number };
export function BudgetForm({ budget }: { budget: B }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [b, setB] = useState({ ...budget, dc: budget.dailyCostLimitUsd?.toString() ?? "", mc: budget.monthlyCostLimitUsd?.toString() ?? "" });
  const num = (v: string) => (v === "" ? null : Number(v));
  return (
    <Form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/ai/budget", { method: "PUT", body: { dailyTokenLimit: b.dailyTokenLimit, monthlyTokenLimit: b.monthlyTokenLimit, dailyCostLimitUsd: num(b.dc), monthlyCostLimitUsd: num(b.mc), maxOutputTokens: b.maxOutputTokens } })); }}>
      <div className="grid grid-cols-2 gap-2">
        <label className="label">Daily tokens<input className="input" type="number" min={0} value={b.dailyTokenLimit} onChange={(e) => setB({ ...b, dailyTokenLimit: Number(e.target.value) })} /></label>
        <label className="label">Monthly tokens<input className="input" type="number" min={0} value={b.monthlyTokenLimit} onChange={(e) => setB({ ...b, monthlyTokenLimit: Number(e.target.value) })} /></label>
        <label className="label">Daily cost limit $<input className="input" inputMode="decimal" placeholder="none" value={b.dc} onChange={(e) => setB({ ...b, dc: e.target.value.replace(/[^\d.]/g, "") })} /></label>
        <label className="label">Monthly cost limit $<input className="input" inputMode="decimal" placeholder="none" value={b.mc} onChange={(e) => setB({ ...b, mc: e.target.value.replace(/[^\d.]/g, "") })} /></label>
        <label className="label col-span-2">Max output tokens per call<input className="input" type="number" min={64} max={16000} value={b.maxOutputTokens} onChange={(e) => setB({ ...b, maxOutputTokens: Number(e.target.value) })} /></label>
      </div>
      <Button size="sm" variant="primary" disabled={busy}>Save limits</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function AgentToggle({ agent, enabled, tier, defaultTier, actionLimit }: { agent: string; enabled: boolean; tier: "light" | "strong" | null; defaultTier: string; actionLimit: number }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/agents/${agent}`, { method: "PATCH", body: { enabled: !enabled } }))}>{enabled ? "Switch off" : "Switch on"}</Button>
      <label className="flex items-center gap-1.5 text-xs text-muted">Model
        <select className="input !h-8 !py-0 text-xs" value={tier ?? ""} disabled={busy} onChange={(e) => run(() => api(`/api/agents/${agent}`, { method: "PATCH", body: { tierOverride: e.target.value || null } }))}>
          <option value="">Default ({defaultTier})</option><option value="light">Light</option><option value="strong">Strong</option></select></label>
      <label className="flex items-center gap-1.5 text-xs text-muted">Actions/day
        <input className="input !h-8 !min-h-8 !w-16 !py-0 text-xs" type="number" min={0} max={1000} defaultValue={actionLimit} disabled={busy} aria-label="Maximum actions per 24 hours"
          onBlur={(e) => { const v = Number(e.target.value); if (Number.isInteger(v) && v !== actionLimit) void run(() => api(`/api/agents/${agent}`, { method: "PATCH", body: { dailyActionLimit: v } })); }} /></label>
      <ErrorText error={error} />
    </div>
  );
}

export function AddLimit({ agents, providers, people }: { people: { id: string; label: string }[]; agents: { id: string; label: string }[]; providers: { id: string; label: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [scope, setScope] = useState<"agent" | "provider" | "user">("user");
  const [key, setKey] = useState("*");
  const [v, setV] = useState({ dt: "", mt: "", dc: "", mc: "" });
  const opts = scope === "agent" ? agents : scope === "user" ? people : providers;
  const num = (x: string) => (x === "" ? null : Number(x));
  return (
    <Form className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7 [&>*]:min-w-0" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/ai/limits", { body: { scope, scopeKey: key, dailyTokens: num(v.dt), monthlyTokens: num(v.mt), dailyCostUsd: num(v.dc), monthlyCostUsd: num(v.mc) } })); }}>
      <label className="label">Scope<select className="input" value={scope} onChange={(e) => { setScope(e.target.value as "agent" | "provider" | "user"); setKey(""); }}><option value="user">Person</option><option value="agent">Agent</option><option value="provider">Provider</option></select></label>
      <label className="label">Which<select className="input" value={key} onChange={(e) => setKey(e.target.value)} required><option value="">Choose…</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
      <label className="label">Tokens/day<input className="input" inputMode="numeric" value={v.dt} onChange={(e) => setV({ ...v, dt: e.target.value.replace(/\D/g, "") })} /></label>
      <label className="label">Tokens/month<input className="input" inputMode="numeric" value={v.mt} onChange={(e) => setV({ ...v, mt: e.target.value.replace(/\D/g, "") })} /></label>
      <label className="label">$/day<input className="input" inputMode="decimal" value={v.dc} onChange={(e) => setV({ ...v, dc: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      <label className="label">$/month<input className="input" inputMode="decimal" value={v.mc} onChange={(e) => setV({ ...v, mc: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      <div className="flex items-end"><Button variant="primary" className="w-full" disabled={busy || !key}>Add limit</Button></div>
      <div className="sm:col-span-3 lg:col-span-7"><ErrorText error={error} /></div>
    </Form>
  );
}

export function DeleteLimit({ id }: { id: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/ai/limits/${id}`, { method: "DELETE" }))}>Remove</Button>;
}
