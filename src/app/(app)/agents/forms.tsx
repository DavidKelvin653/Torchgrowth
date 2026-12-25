"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function AddAgent() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ manifestUrl: "", manifest: "", apiKey: "", handle: "" });
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      let manifest: unknown;
      if (f.manifest.trim()) { try { manifest = JSON.parse(f.manifest); } catch { throw new Error("The pasted manifest is not valid JSON"); } }
      const r = await api<{ status: string; inspection: { verdict: string } }>("/api/agent-connect", { body: { ...(f.manifestUrl ? { manifestUrl: f.manifestUrl } : {}), ...(manifest ? { manifest } : {}), ...(f.apiKey ? { apiKey: f.apiKey } : {}), ...(f.handle ? { handle: f.handle } : {}) } });
      setMsg(`Inspection finished: ${r.inspection.verdict}. ${r.status === "rejected" ? "It cannot be activated." : "Review and approve it to activate."}`);
      setF({ manifestUrl: "", manifest: "", apiKey: "", handle: "" });
    }); }}>
      <label className="label">Manifest URL<input className="input" type="url" value={f.manifestUrl} onChange={(e) => setF({ ...f, manifestUrl: e.target.value })} placeholder="https://agent.example.com/torch-agent.json" /></label>
      <label className="label">…or paste the manifest JSON<textarea className="input !min-h-[90px] font-mono text-xs" value={f.manifest} onChange={(e) => setF({ ...f, manifest: e.target.value })} /></label>
      <label className="label">API key (optional, stored encrypted)<input className="input" type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} /></label>
      <label className="label">Handle for @mentions (optional)<input className="input" value={f.handle} onChange={(e) => setF({ ...f, handle: e.target.value.toLowerCase() })} placeholder="podcast-pro" /></label>
      <Button variant="primary" className="w-full" disabled={busy || (!f.manifestUrl && !f.manifest.trim())}>{busy ? "Inspecting…" : "Inspect agent"}</Button>
      {msg && <p role="status" className="text-sm text-ok">{msg}</p>}
      <ErrorText error={error} />
    </Form>
  );
}

type A = { id: string; protocol: string; permissions: { id: string; label: string }[]; tools: string[]; capabilities: { id: string; title: string; redundant: boolean }[]; paid: boolean };
export function ApproveAgent({ agent }: { agent: A }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [scopes, setScopes] = useState<string[]>([]);
  const [tools, setTools] = useState<string[]>([]);
  const [taskTool, setTaskTool] = useState<string>("");
  const [caps, setCaps] = useState<string[]>(agent.capabilities.filter((c) => !c.redundant).map((c) => c.id));
  const [limit, setLimit] = useState("");
  const [rate, setRate] = useState(30);
  const [reason, setReason] = useState("");
  const [ok, setOk] = useState(false);
  const flip = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const needsReason = caps.some((c) => agent.capabilities.find((x) => x.id === c)?.redundant);
  return (
    <details className="mt-3 rounded-[12px] border border-warn/40 bg-warn/5 p-3" open>
      <summary className="cursor-pointer font-semibold">Review and approve</summary>
      <Form className="mt-2 space-y-2.5 text-sm" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/api/agent-connect/${agent.id}`, { body: { action: "approve", grantedScopes: scopes, allowedTools: tools, taskTool: taskTool || null, approvedCapabilities: caps, monthlyCostLimitUsd: limit ? Number(limit) : null, ratePerHour: rate, ...(reason ? { exceptionReason: reason } : {}), confirm: true } })); }}>
        <fieldset><legend className="label">Responsibilities it may take</legend>{agent.capabilities.map((c) => <label key={c.id} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[#FF6A27]" checked={caps.includes(c.id)} onChange={() => flip(caps, setCaps, c.id)} />{c.title}{c.redundant ? <span className="text-xs text-bad">(redundant)</span> : null}</label>)}</fieldset>
        {needsReason && <label className="label">Why is it better than your existing agents? (required, 30+ characters)<textarea className="input !min-h-[60px]" value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
        <fieldset><legend className="label">Data it may receive</legend>{agent.permissions.length ? agent.permissions.map((p) => <label key={p.id} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[#FF6A27]" checked={scopes.includes(p.id)} onChange={() => flip(scopes, setScopes, p.id)} />{p.label}</label>) : <p className="text-muted">It asks for no Torch data.</p>}</fieldset>
        {agent.tools.length > 0 && <fieldset><legend className="label">Tools Torch may call</legend>{agent.tools.map((t) => <label key={t} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[#FF6A27]" checked={tools.includes(t)} onChange={() => flip(tools, setTools, t)} /><code>{t}</code></label>)}</fieldset>}
        {agent.protocol === "mcp" && <label className="label">Tool that receives Arena tasks<select className="input" value={taskTool} onChange={(e) => setTaskTool(e.target.value)}><option value="">Choose…</option>{tools.map((t) => <option key={t}>{t}</option>)}</select></label>}
        <div className="grid grid-cols-2 gap-2">
          <label className="label">Calls per hour<input className="input" type="number" min={1} max={600} value={rate} onChange={(e) => setRate(Number(e.target.value))} /></label>
          <label className="label">Monthly limit ${agent.paid ? " (required)" : ""}<input className="input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={agent.paid ? "e.g. 20" : "none"} /></label>
        </div>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#FF6A27]" checked={ok} onChange={(e) => setOk(e.target.checked)} /><span>I approve this agent for these responsibilities, data and limits. It cannot publish, spend or use Torch tools.</span></label>
        <Button variant="primary" disabled={busy || !ok || !caps.length}>Approve and activate</Button>
        <ErrorText error={error} />
      </Form>
    </details>
  );
}

export function AgentControls({ id, status }: { id: string; status: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const act = (action: string, ask?: string) => { if (!ask || confirm(ask)) void run(() => api(`/api/agent-connect/${id}`, { body: { action } })); };
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {status === "active" && <Button size="sm" disabled={busy} onClick={() => act("disable")}>Disable</Button>}
      {status === "disabled" && <Button size="sm" disabled={busy} onClick={() => act("enable")}>Enable</Button>}
      {status !== "rejected" && <Button size="sm" disabled={busy} onClick={() => act("reinspect")}>Re-run inspection</Button>}
      <Button size="sm" variant="danger" disabled={busy} onClick={() => act("disconnect", "Disconnect this agent? Its stored key and settings are deleted.")}>Disconnect</Button>
      <ErrorText error={error} />
    </div>
  );
}
