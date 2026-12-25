"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ApiError, Form, ErrorText, useAction, useApi } from "@/components/client";

type Tool = { id: string; title: string; description: string; permission: string; sensitive: boolean };
type Model = { ref: string; label: string; available: boolean };
type Config = {
  role: string; personality: { tone: string; traits: string[] }; instructions: string; objectives: string[]; measures: string[]; autonomy: "read" | "draft" | "ask" | "brand"; tools: string[]; modelRef: string | null; tier: "light" | "strong"; keywords: string[];
  budget: { dailyTokens: number | null; monthlyCostUsd: number | null; dailyToolCalls: number | null }; collaboration: { mentions: boolean; team: boolean; debate: boolean; consult: boolean; autoRoute: boolean }; knowledge: { enabled: boolean; maxChunks: number };
};
type Draft = { handle: string; name: string; icon: string; color: string; config: Config };
type Overlap = { agent: string; name: string; toolCover: number; keywordCover: number; verdict: string }[];
const TONES = ["professional", "friendly", "direct", "playful", "analytical"];
const op = (api: ReturnType<typeof useApi>) => <T,>(body: Record<string, unknown>) => api<T>("/api/builder", { body });

/** Plain-language creation → editable draft → saved as version 1 (draft status). */
export function Creator({ tools, models }: { tools: Tool[]; models: Model[] }) {
  const api = op(useApi());
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [desc, setDesc] = useState("");
  const [draft, setDraft] = useState<(Draft & { source: string; note: string | null; overlap: Overlap }) | null>(null);
  if (draft) return (
    <div className="space-y-2">
      <p role="status" className="text-sm">{draft.source === "ai" ? "Drafted by your AI Engine." : `Drafted from a template${draft.note ? ` (AI Engine unavailable: ${draft.note})` : ""}.`} Review everything before saving.</p>
      <AgentForm initial={draft} tools={tools} models={models} submitLabel="Save as draft" busy={busy} error={error} withHandle onCancel={() => setDraft(null)}
        onSubmit={(d) => void run(async () => { const a = await api<{ id: string }>({ op: "create", agent: { handle: d.handle, name: d.name, icon: d.icon, color: d.color, config: d.config, note: "Created in Agent Builder" } }); setDraft(null); setDesc(""); router.push(`/builder?a=${a.id}`); })} />
    </div>
  );
  return (
    <Form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ source: string; note: string | null; draft: Draft; overlap: Overlap }>({ op: "draft", description: desc }); setDraft({ ...r.draft, source: r.source, note: r.note, overlap: r.overlap }); }, { refresh: false }); }}>
      <label className="label">What should this agent do?<textarea className="input !min-h-[110px]" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Answer wholesale enquiries using our price list and FAQ, friendly and brief, and flag big orders to me." /></label>
      <Button variant="primary" className="w-full" disabled={busy || desc.trim().length < 15}>{busy ? "Drafting…" : "Draft agent"}</Button>
      <ErrorText error={error} />
    </Form>
  );
}

function AgentForm({ initial, tools, models, submitLabel, busy, error, withHandle, onSubmit, onCancel }: {
  initial: Draft; tools: Tool[]; models: Model[]; submitLabel: string; busy: boolean; error: string | null; withHandle?: boolean; onSubmit: (d: Draft & { note?: string }) => void; onCancel?: () => void;
}) {
  // A tool that is switched off right now cannot be saved with the agent, so it is taken out in plain sight.
  const gone = initial.config.tools.filter((t) => !tools.some((x) => x.id === t));
  const [d, setD] = useState<Draft>({ ...initial, config: { ...initial.config, tools: initial.config.tools.filter((t) => !gone.includes(t)) } });
  const [goals, setGoals] = useState(initial.config.objectives.join("\n")), [measures, setMeasures] = useState(initial.config.measures.join("\n"));
  const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 5);
  const [note, setNote] = useState("");
  const c = d.config;
  const set = (patch: Partial<Config>) => setD({ ...d, config: { ...c, ...patch } });
  const flip = (id: string) => set({ tools: c.tools.includes(id) ? c.tools.filter((t) => t !== id) : [...c.tools, id] });
  const groups = ["read", "draft", "control"].map((p) => ({ p, items: tools.filter((t) => t.permission === p) }));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  return (
    <Form className="space-y-2.5 text-sm" onSubmit={(e) => { e.preventDefault(); onSubmit({ ...d, config: { ...c, objectives: lines(goals), measures: lines(measures) }, ...(note ? { note } : {}) }); }}>
      <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-2">
        <label className="label">Icon<input className="input text-center" value={d.icon} maxLength={4} onChange={(e) => setD({ ...d, icon: e.target.value })} /></label>
        <label className="label">Name<input className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} required minLength={2} maxLength={60} /></label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {withHandle ? <label className="label">Handle (@mention)<input className="input" value={d.handle} onChange={(e) => setD({ ...d, handle: e.target.value.toLowerCase() })} required pattern="[a-z][a-z0-9-]{1,30}" /></label> : <span />}
        <label className="label">Colour<input className="input !h-10 !p-1" type="color" value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} /></label>
      </div>
      <label className="label">Role (one line)<input className="input" value={c.role} onChange={(e) => set({ role: e.target.value })} required minLength={5} maxLength={200} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="label">Personality<select className="input" value={c.personality.tone} onChange={(e) => set({ personality: { ...c.personality, tone: e.target.value } })}>{TONES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label className="label">Traits (comma-separated)<input className="input" value={c.personality.traits.join(", ")} onChange={(e) => set({ personality: { ...c.personality, traits: e.target.value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 5) } })} /></label>
      </div>
      <label className="label">Instructions<textarea className="input !min-h-[140px]" value={c.instructions} onChange={(e) => set({ instructions: e.target.value })} required minLength={20} maxLength={4000} /></label>
      <label className="label">Goals (one per line, up to 5)<textarea className="input" rows={2} value={goals} onChange={(e) => setGoals(e.target.value)} /></label>
      <label className="label">How you will judge its work (one per line, up to 5)<textarea className="input" rows={2} value={measures} onChange={(e) => setMeasures(e.target.value)} /></label>
      <label className="label">What it may do<select className="input" value={c.autonomy} onChange={(e) => set({ autonomy: e.target.value as Config["autonomy"] })}><option value="read">Only read and advise</option><option value="draft">Read and prepare drafts</option><option value="ask">Ask you before every action</option><option value="brand">Follow the brand&apos;s autonomy level</option></select></label>
      {gone.length > 0 && <p className="text-sm text-warn">Not available now and left out when you save: {gone.join(", ")}</p>}
      <fieldset className="rounded-[12px] border border-white/10 p-2.5"><legend className="label px-1">Tools and permissions ({c.tools.length}/25)</legend>
        {groups.map((g) => g.items.length ? <details key={g.p} open={g.p === "read"}><summary className="cursor-pointer py-1 font-semibold capitalize">{g.p === "read" ? "Read data" : g.p === "draft" ? "Create drafts" : "Actions (need your approval)"} · {g.items.filter((t) => c.tools.includes(t.id)).length} chosen</summary>
          <div className="grid gap-1 sm:grid-cols-2">{g.items.map((t) => <label key={t.id} className="flex items-start gap-2" title={t.description}><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[#FF6A27]" checked={c.tools.includes(t.id)} onChange={() => flip(t.id)} /><span className="min-w-0">{t.title}{t.sensitive ? <span className="text-xs text-warn"> · approval</span> : null}</span></label>)}</div></details> : null)}
        <p className="mt-1 text-xs text-muted">Publishing, spending and agent-management tools are not offered to custom agents.</p>
      </fieldset>
      <div className="grid grid-cols-2 gap-2">
        <label className="label">Model<select className="input" value={c.modelRef ?? ""} onChange={(e) => set({ modelRef: e.target.value || null })}><option value="">Automatic (AI Engine routing)</option>{models.map((m) => <option key={m.ref} value={m.ref} disabled={!m.available}>{m.label}</option>)}</select></label>
        <label className="label">Model strength<select className="input" value={c.tier} onChange={(e) => set({ tier: e.target.value as Config["tier"] })}><option value="light">Light (cheaper)</option><option value="strong">Strong</option></select></label>
      </div>
      <label className="label">Routing words (comma-separated)<input className="input" value={c.keywords.join(", ")} onChange={(e) => set({ keywords: e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 15) })} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="label">Daily token limit<input className="input" inputMode="numeric" value={c.budget.dailyTokens ?? ""} onChange={(e) => set({ budget: { ...c.budget, dailyTokens: num(e.target.value) } })} placeholder="none" /></label>
        <label className="label">Monthly cost limit ($)<input className="input" inputMode="decimal" value={c.budget.monthlyCostUsd ?? ""} onChange={(e) => set({ budget: { ...c.budget, monthlyCostUsd: num(e.target.value) } })} placeholder="none" /></label>
        <label className="label">Tool uses a day<input className="input" inputMode="numeric" value={c.budget.dailyToolCalls ?? ""} onChange={(e) => set({ budget: { ...c.budget, dailyToolCalls: num(e.target.value) } })} placeholder="none" /></label>
      </div>
      <fieldset className="grid gap-1 sm:grid-cols-2"><legend className="label">Collaboration</legend>
        {([["mentions", "Can be @mentioned in the Arena"], ["team", "Joins Team Arena"], ["debate", "Joins Debate Arena"], ["consult", "Can be consulted / consult others"], ["autoRoute", "Arena may route matching requests to it"]] as const).map(([k, l]) =>
          <label key={k} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[#FF6A27]" checked={c.collaboration[k]} onChange={(e) => set({ collaboration: { ...c.collaboration, [k]: e.target.checked } })} />{l}</label>)}
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[#FF6A27]" checked={c.knowledge.enabled} onChange={(e) => set({ knowledge: { ...c.knowledge, enabled: e.target.checked } })} />Use its knowledge base</label>
      </fieldset>
      {!withHandle && <label className="label">Change note (optional)<input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>}
      <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy}>{busy ? "Saving…" : submitLabel}</Button>{onCancel && <Button type="button" onClick={onCancel}>Discard</Button>}</div>
      <ErrorText error={error} />
    </Form>
  );
}

export function AgentEditor({ agent, tools, models }: { agent: Draft & { id: string }; tools: Tool[]; models: Model[] }) {
  const api = op(useApi());
  const { run, busy, error } = useAction();
  const [saved, setSaved] = useState(false);
  return (
    <>
      <AgentForm initial={agent} tools={tools} models={models} submitLabel="Save new version" busy={busy} error={error}
        onSubmit={(d) => void run(async () => { await api({ op: "update", id: agent.id, patch: { name: d.name, icon: d.icon, color: d.color, config: d.config, ...(d.note ? { note: d.note } : {}) } }); setSaved(true); })} />
      {saved && <p role="status" className="mt-2 text-sm text-ok">Saved as a new version.</p>}
    </>
  );
}

export function AgentActions({ agent }: { agent: { id: string; handle: string; name: string; status: string } }) {
  const api = op(useApi());
  const router = useRouter();
  const { run, busy, error } = useAction();
  const status = (s: string, ask?: string) => { if (!ask || confirm(ask)) void run(async () => {
    try { await api({ op: "status", id: agent.id, status: s }); } catch (e) { if (!(e instanceof ApiError && e.code === "TESTS_FIRST")) throw e; if (!confirm(`${e.message}. Activate it anyway?`)) throw e; await api({ op: "status", id: agent.id, status: s, anyway: true }); }
  }); };
  const download = () => void run(async () => {
    const doc = await api({ op: "export", id: agent.id });
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `${agent.handle}.torch-agent.json`; a.click(); URL.revokeObjectURL(url);
  }, { refresh: false });
  const dup = () => { const h = prompt("Handle for the copy", `${agent.handle}-copy`.slice(0, 31)); if (h) void run(async () => { const c = await api<{ id: string }>({ op: "duplicate", id: agent.id, handle: h }); router.push(`/builder?a=${c.id}`); }); };
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {agent.status === "draft" && <Button size="sm" variant="primary" disabled={busy} onClick={() => status("active")}>Activate</Button>}
      {agent.status === "active" && <Button size="sm" disabled={busy} onClick={() => status("draft")}>Move to draft</Button>}
      {agent.status === "archived" ? <Button size="sm" disabled={busy} onClick={() => status("draft")}>Restore as draft</Button>
        : <Button size="sm" variant="danger" disabled={busy} onClick={() => status("archived", `Archive ${agent.name}? It stops answering immediately.`)}>Archive</Button>}
      <Button size="sm" disabled={busy} onClick={dup}>Duplicate</Button>
      <Button size="sm" disabled={busy} onClick={download}>Export JSON</Button>
      <ErrorText error={error} />
    </div>
  );
}

export function ImportAgent() {
  const api = op(useApi());
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [text, setText] = useState("");
  const [handle, setHandle] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      let doc: unknown; try { doc = JSON.parse(text); } catch { throw new Error("That is not valid JSON"); }
      const r = await api<{ agent: { id: string }; droppedTools: string[]; modelCleared: boolean }>({ op: "import", doc, handle });
      setMsg(`Imported as a draft.${r.droppedTools.length ? ` Tools not available here were left out: ${r.droppedTools.join(", ")}.` : ""}${r.modelCleared ? " Choose a model again (models are not carried between brands)." : ""}`);
      setText(""); setHandle(""); router.push(`/builder?a=${r.agent.id}`);
    }); }}>
      <label className="label">Exported JSON<textarea className="input !min-h-[80px] font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="label">Or choose a file<input className="input" type="file" accept="application/json,.json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setText); }} /></label>
      <label className="label">New handle (optional)<input className="input" value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase())} /></label>
      <Button className="w-full" disabled={busy || !text.trim()}>Import</Button>
      {msg && <p role="status" className="text-sm text-ok">{msg}</p>}
      <ErrorText error={error} />
    </Form>
  );
}

export function KnowledgeForm({ id }: { id: string }) {
  const api = op(useApi());
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ title: "", content: "" });
  return (
    <Form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api({ op: "knowledge.add", id, ...f }); setF({ title: "", content: "" }); }); }}>
      <label className="label">Title<input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={160} /></label>
      <label className="label">Text (paste, or load a .txt/.md file)<textarea className="input !min-h-[100px]" value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} /></label>
      <input className="input" type="file" accept=".txt,.md,text/plain,text/markdown" aria-label="Load a text file" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then((t) => setF((x) => ({ title: x.title || file.name.replace(/\.[^.]+$/, ""), content: t.slice(0, 200_000) }))); }} />
      <Button size="sm" disabled={busy || !f.title.trim() || !f.content.trim()}>Add document</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function RemoveDoc({ id, docId }: { id: string; docId: string }) {
  const api = op(useApi());
  const { run, busy } = useAction();
  return <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm("Remove this document from the knowledge base?")) void run(() => api({ op: "knowledge.remove", id, docId })); }}>Remove</Button>;
}

export function Rollback({ id, version }: { id: string; version: number }) {
  const api = op(useApi());
  const { run, busy, error } = useAction();
  return <><Button size="sm" disabled={busy} onClick={() => { if (confirm(`Restore version ${version}? It is saved as a new version; history is kept.`)) void run(() => api({ op: "rollback", id, version })); }}>Roll back</Button><ErrorText error={error} /></>;
}

type TestResult = { text: string; version: number; model: string; provider: string; usage: { inputTokens: number; outputTokens: number; costUsd: number | null }; tools: { tool: string; status: string }[]; withheldTools: string[]; knowledge: string[] };
export function Playground({ id, versions, current }: { id: string; versions: number[]; current: number }) {
  const api = op(useApi());
  const { run, busy, error } = useAction();
  const [msg, setMsg] = useState("");
  const [version, setVersion] = useState(current);
  const [out, setOut] = useState<TestResult | null>(null);
  return (
    <Form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); void run(async () => setOut(await api<TestResult>({ op: "test", id, message: msg, version })), { refresh: true }); }}>
      <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2">
        <label className="label">Test message<input className="input" value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={4000} /></label>
        <label className="label">Version<select className="input" value={version} onChange={(e) => setVersion(Number(e.target.value))}>{versions.map((v) => <option key={v} value={v}>v{v}{v === current ? " (current)" : ""}</option>)}</select></label>
      </div>
      <Button variant="primary" disabled={busy || !msg.trim()}>{busy ? "Running…" : "Run test"}</Button>
      <ErrorText error={error} />
      {out && <div className="rounded-[12px] border border-white/10 p-3" role="status">
        <p className="mb-1 text-xs text-muted">v{out.version} · {out.model} via {out.provider} · {out.usage.inputTokens + out.usage.outputTokens} tokens{out.usage.costUsd ? ` · $${out.usage.costUsd.toFixed(4)}` : ""}</p>
        <p className="whitespace-pre-wrap">{out.text || "(empty answer)"}</p>
        {out.tools.length > 0 && <p className="mt-2 text-xs text-muted">Tools: {out.tools.map((t) => `${t.tool} (${t.status})`).join(", ")}</p>}
        {out.withheldTools.length > 0 && <p className="text-xs text-muted">Not run in the playground: {out.withheldTools.join(", ")}</p>}
        {out.knowledge.length > 0 && <p className="text-xs text-muted">Knowledge used: {out.knowledge.join(", ")}</p>}
      </div>}
    </Form>
  );
}
