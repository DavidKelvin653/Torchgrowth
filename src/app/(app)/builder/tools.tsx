"use client";
import { useState } from "react";
import type { ToolConfigT, ToolView } from "@/agents/custom-tools";
import { Badge, Button, Empty } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const blank = (): ToolConfigT => ({ title: "", description: "", method: "GET", url: "", effect: "read", inputs: [], outputs: [], auth: { kind: "none", header: "" }, timeoutSeconds: 15, retries: 0, dailyCalls: 100, costUsd: 0, monthlyUsd: null });
const TYPE = { text: "Text", number: "Number", yesno: "Yes or no", any: "Anything" };

function ToolForm({ tool, onDone }: { tool: ToolView | null; onDone: () => void }) {
  const api = useApi(), { run, busy, error } = useAction(), [c, setC] = useState<ToolConfigT>(tool?.config ?? blank()), [handle, setHandle] = useState(""), [key, setKey] = useState("");
  const set = (p: Partial<ToolConfigT>) => setC({ ...c, ...p }), fixed = !["GET", "POST"].includes(c.method), n = (t: string) => (t.trim() === "" ? 0 : Number(t));
  const row = <K extends "inputs" | "outputs">(k: K, i: number, p: Partial<ToolConfigT[K][number]>) => set({ [k]: c[k].map((x, j) => (j === i ? { ...x, ...p } : x)) } as never);
  const drop = (k: "inputs" | "outputs", i: number) => set({ [k]: (c[k] as unknown[]).filter((_, j) => j !== i) } as never);
  return <Form className="grid max-w-2xl gap-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/builder", { body: { op: "tool.save", tool: { ...(tool ? { id: tool.id } : { handle }), config: c, ...(key ? { key } : {}) } } }); onDone(); }); }}>
    <label className="label">Name<input className="input" required minLength={2} maxLength={60} value={c.title} onChange={(e) => { set({ title: e.target.value }); if (!tool) setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 40)); }} placeholder="Delivery price" /></label>
    <label className="label">When should an agent use it?<textarea className="input" required minLength={10} maxLength={500} rows={2} value={c.description} onChange={(e) => set({ description: e.target.value })} placeholder="Gives the delivery price for a city" /></label>
    <fieldset className="grid gap-2"><legend className="label">What does it do?</legend>
      <label className="flex items-center gap-2"><input type="radio" name="effect" className="size-5" checked={c.effect === "read"} disabled={fixed} onChange={() => set({ effect: "read" })} />Only looks something up</label>
      <label className="flex items-center gap-2"><input type="radio" name="effect" className="size-5" checked={c.effect === "change"} onChange={() => set({ effect: "change", retries: 0 })} />Changes or sends something. You approve every use.</label></fieldset>
    <div className="grid gap-2 sm:grid-cols-[130px_minmax(0,1fr)]"><label className="label">Method<select className="input" value={c.method} onChange={(e) => { const m = e.target.value as ToolConfigT["method"]; set({ method: m, ...(["GET", "POST"].includes(m) ? {} : { effect: "change", retries: 0 }) }); }}>{["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <option key={m}>{m}</option>)}</select></label>
      <label className="label">Web address<input className="input" required inputMode="url" value={c.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://api.example.com/prices/{city}" /></label></div>
    <fieldset className="grid gap-2"><legend className="label">What the agent fills in</legend>{c.inputs.map((x, i) => <div key={i} className="grid grid-cols-2 gap-2 border-b border-line pb-3 sm:grid-cols-[1fr_110px_2fr_auto]">
      <input className="input" aria-label={`Input ${i + 1} name`} placeholder="city" value={x.name} onChange={(e) => row("inputs", i, { name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} />
      <select className="input" aria-label={`Input ${i + 1} type`} value={x.type} onChange={(e) => row("inputs", i, { type: e.target.value as "text" })}>{(["text", "number", "yesno"] as const).map((t) => <option key={t} value={t}>{TYPE[t]}</option>)}</select>
      <input className="input col-span-2 sm:col-span-1" aria-label={`Input ${i + 1} meaning`} placeholder="What it means" value={x.about} onChange={(e) => row("inputs", i, { about: e.target.value })} />
      <span className="col-span-2 flex items-center gap-3 sm:col-span-1"><label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={x.required} onChange={(e) => row("inputs", i, { required: e.target.checked })} />Needed</label><Button size="sm" type="button" onClick={() => drop("inputs", i)}>Remove</Button></span></div>)}
      <div><Button size="sm" type="button" disabled={c.inputs.length >= 12} onClick={() => set({ inputs: [...c.inputs, { name: "", type: "text", required: true, about: "" }] })}>Add an input</Button></div></fieldset>
    <div className="grid gap-2 sm:grid-cols-2"><label className="label">Key<select className="input" value={c.auth.kind} onChange={(e) => set({ auth: { kind: e.target.value as "none", header: e.target.value === "header" ? "X-Api-Key" : "" } })}><option value="none">No key needed</option><option value="bearer">Bearer token</option><option value="header">Key in a header</option></select></label>
      {c.auth.kind === "header" && <label className="label">Header name<input className="input" value={c.auth.header} onChange={(e) => set({ auth: { ...c.auth, header: e.target.value } })} /></label>}
      {c.auth.kind !== "none" && <label className="label">{tool?.hasKey ? "New key (leave empty to keep the saved one)" : "Your key"}<input className="input" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>}</div>
    <details><summary className="cursor-pointer py-2 font-medium">Limits and answer</summary><div className="grid gap-3 pt-2">
      <div className="grid grid-cols-2 gap-2"><label className="label">Uses a day<input className="input" inputMode="numeric" value={c.dailyCalls} onChange={(e) => set({ dailyCalls: n(e.target.value) })} /></label><label className="label">Wait at most (seconds)<input className="input" inputMode="numeric" value={c.timeoutSeconds} onChange={(e) => set({ timeoutSeconds: n(e.target.value) })} /></label>
        {c.effect === "read" && <label className="label">Try again after a failure<select className="input" value={c.retries} onChange={(e) => set({ retries: Number(e.target.value) })}><option value={0}>No</option><option value={1}>Once</option><option value={2}>Twice</option></select></label>}
        <label className="label">Price of one use ($)<input className="input" type="number" min={0} step="any" value={c.costUsd} onChange={(e) => set({ costUsd: n(e.target.value) })} /></label><label className="label">Limit a month ($)<input className="input" type="number" min={0} step="any" value={c.monthlyUsd ?? ""} onChange={(e) => set({ monthlyUsd: e.target.value === "" ? null : Number(e.target.value) })} /></label></div>
      <p className="text-sm text-muted">Name the parts of the answer an agent may see. Without any, it sees the whole answer.</p>
      {c.outputs.map((x, i) => <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1.5fr_110px_auto]"><input className="input" aria-label={`Answer ${i + 1} name`} placeholder="price" value={x.name} onChange={(e) => row("outputs", i, { name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} /><input className="input" aria-label={`Answer ${i + 1} place`} placeholder="data.price" value={x.path} onChange={(e) => row("outputs", i, { path: e.target.value.trim() })} />
        <select className="input" aria-label={`Answer ${i + 1} type`} value={x.type} onChange={(e) => row("outputs", i, { type: e.target.value as "any" })}>{(["text", "number", "yesno", "any"] as const).map((t) => <option key={t} value={t}>{TYPE[t]}</option>)}</select><Button size="sm" type="button" onClick={() => drop("outputs", i)}>Remove</Button></div>)}
      <div><Button size="sm" type="button" onClick={() => set({ outputs: [...c.outputs, { name: "", path: "", type: "text" }] })}>Add a part</Button></div></div></details>
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy}>Save tool</Button><Button type="button" onClick={onDone}>Cancel</Button></div><ErrorText error={error} />
  </Form>;
}

function Test({ t }: { t: ToolView }) {
  const api = useApi(), { run, busy, error } = useAction(), [v, setV] = useState<Record<string, string>>({}), [out, setOut] = useState<{ sent: boolean; ok: boolean; request: string; answer: string | null } | null>(null);
  const input = () => Object.fromEntries(t.config.inputs.filter((i) => (v[i.name] ?? "") !== "" || (i.type === "yesno" && i.required)).map((i) => [i.name, i.type === "number" ? Number(v[i.name]) : i.type === "yesno" ? v[i.name] === "yes" : v[i.name]]));
  return <Form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => setOut(await api("/api/builder", { body: { op: "tool.test", id: t.id, input: input() } }))); }}>
    {t.config.inputs.map((i) => <label key={i.name} className="label">{i.about || i.name}{i.type === "yesno" ? <select className="input" value={v[i.name] ?? ""} onChange={(e) => setV({ ...v, [i.name]: e.target.value })}><option value="">No</option><option value="yes">Yes</option></select> : <input className="input" required={i.required} inputMode={i.type === "number" ? "decimal" : "text"} value={v[i.name] ?? ""} onChange={(e) => setV({ ...v, [i.name]: e.target.value })} />}</label>)}
    <div><Button size="sm" disabled={busy}>{t.config.effect === "read" ? "Test it" : "Show what it would send"}</Button></div><ErrorText error={error} />
    {out && <div role="status" className="grid gap-1 text-sm"><p className={out.ok ? "text-ok" : "text-bad"}>{!out.sent ? "Nothing was sent. This is the request an agent would ask you to approve:" : out.ok ? "It works." : out.answer}</p><pre className="overflow-x-auto whitespace-pre-wrap break-all text-xs text-muted">{out.request}</pre>{out.ok && out.answer && <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{out.answer}</pre>}</div>}</Form>;
}

export function Tools({ tools, manage }: { tools: ToolView[]; manage: boolean }) {
  const api = useApi(), { run, busy, error } = useAction(), [edit, setEdit] = useState<ToolView | "new" | null>(null);
  if (edit) return <ToolForm tool={edit === "new" ? null : edit} onDone={() => setEdit(null)} />;
  const op = (body: Record<string, unknown>) => void run(() => api("/api/builder", { body }));
  return <div className="max-w-3xl">{manage && <Button variant="primary" onClick={() => setEdit("new")}>Add a tool</Button>}<ErrorText error={error} />
    {tools.length ? <ul className="mt-4 divide-y divide-line">{tools.map((t) => <li key={t.id} className="py-4"><h2 className="font-semibold">{t.config.title} <Badge tone={t.status === "active" ? "ok" : "muted"}>{t.status === "active" ? "On" : t.status === "off" ? "Off" : "Not on yet"}</Badge></h2>
      <p className="text-sm text-muted">{t.config.description}</p><p className="break-all text-sm">{t.config.method} {t.config.url}</p>
      <p className="text-sm text-muted">{t.config.effect === "read" ? "Only looks up" : "You approve every use"}. Used {t.today} of {t.config.dailyCalls} times today{t.config.costUsd > 0 ? `, $${t.monthUsd.toFixed(2)} of $${t.config.monthlyUsd} this month` : ""}. Version {t.version}.</p>
      {manage && <div className="mt-2 flex flex-wrap gap-2">{t.status === "active" ? <Button size="sm" disabled={busy} onClick={() => op({ op: "tool.status", id: t.id, status: "off" })}>Switch off</Button> : <Button size="sm" variant="primary" disabled={busy || (t.config.effect === "read" && !t.tested)} onClick={() => op({ op: "tool.status", id: t.id, status: "active" })}>Switch on</Button>}
        <Button size="sm" onClick={() => setEdit(t)}>Edit</Button>{t.versions.length > 1 && <Button size="sm" disabled={busy} onClick={() => { if (confirm(`Go back to version ${t.versions[1]}? It is saved as a new version.`)) op({ op: "tool.rollback", id: t.id, version: t.versions[1] }); }}>Go back one version</Button>}</div>}
      {manage && t.config.effect === "read" && !t.tested && t.status !== "active" && <p className="mt-2 text-sm text-warn">Test it once, then you can switch it on.</p>}
      {manage && <details className="mt-2"><summary className="cursor-pointer py-1 text-sm font-medium">Test</summary><Test key={t.version} t={t} /></details>}</li>)}</ul>
      : <div className="mt-4"><Empty title="No tools of your own yet">Add the web address of a service you use, for example your delivery company&apos;s price list.</Empty></div>}</div>;
}
