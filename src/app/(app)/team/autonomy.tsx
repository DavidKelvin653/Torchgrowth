"use client";
import { useState } from "react";
import { Button, cn } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type P = { level: string; grantedTools: string[]; maxAutoPerDay: number; missionTokenCap: number; activeFrom: string | null; activeTo: string | null };
export function AutonomyForm({ policy, levels, grantable }: { policy: P; levels: { id: string; label: string; does: string }[]; grantable: { id: string; label: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ ...policy, days: 30, confirm: false });
  const at = levels.findIndex((l) => l.id === f.level), high = at >= 3;
  const dirty = f.level !== policy.level || high;
  return (
    <Form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/autonomy", { body: f }); setF((x) => ({ ...x, confirm: false })); }); }}>
      <fieldset><legend className="text-xl font-semibold">How much may they do alone?</legend>
        <div className="mt-3 grid grid-cols-5 overflow-hidden rounded-[14px] border border-line">{levels.map((l, i) => (
          <label key={l.id} className={cn("relative flex min-h-14 cursor-pointer items-center justify-center border-r border-line px-1 text-center text-xs font-medium last:border-0 has-[:focus-visible]:outline has-[:focus-visible]:-outline-offset-2 sm:text-sm", i <= at ? "bg-ember/12 text-fg" : "text-muted hover:text-fg", i === at && "bg-ember/25 font-semibold")}><input type="radio" name="level" className="sr-only" checked={f.level === l.id} onChange={() => setF({ ...f, level: l.id, confirm: false })} />{l.label}</label>))}</div></fieldset>
      <p className="mt-3">{levels[at]?.does}</p>
      <p className="mt-1 text-sm text-muted">At every level, spending money, messaging people, publishing pages and partner agreements need your approval.</p>
      {high && <div className="mt-5 space-y-4 border-l-2 border-ember pl-5">
        <fieldset><legend className="text-sm font-medium">They may do these without asking</legend>{grantable.map((g) => <label key={g.id} className="mt-1.5 flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-ember" checked={f.grantedTools.includes(g.id)} onChange={(e) => setF({ ...f, grantedTools: e.target.checked ? [...f.grantedTools, g.id] : f.grantedTools.filter((x) => x !== g.id) })} />{g.label}</label>)}{f.level === "executive" && <p className="mt-1.5 text-sm">Start one low-risk mission at a time</p>}</fieldset>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 [&>*]:min-w-0">
          <label className="label">Actions a day<input className="input mt-1" type="number" min={0} max={50} value={f.maxAutoPerDay} onChange={(e) => setF({ ...f, maxAutoPerDay: Number(e.target.value) })} /></label>
          <label className="label">Tokens a mission<input className="input mt-1" type="number" min={1000} max={500000} step={1000} value={f.missionTokenCap} onChange={(e) => setF({ ...f, missionTokenCap: Number(e.target.value) })} /></label>
          <label className="label">From<input className="input mt-1" type="time" value={f.activeFrom ?? ""} onChange={(e) => setF({ ...f, activeFrom: e.target.value || null })} /></label>
          <label className="label">Until<input className="input mt-1" type="time" value={f.activeTo ?? ""} onChange={(e) => setF({ ...f, activeTo: e.target.value || null })} /></label>
          <label className="label">For days<input className="input mt-1" type="number" min={1} max={90} value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} /></label></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-ember" checked={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.checked })} />I authorise my agents to act within these limits. I can take this back at any time.</label></div>}
      {dirty && <div className="mt-4"><Button variant="primary" disabled={busy || (high && !f.confirm)}>{high ? "Authorise" : `Set to ${levels[at]?.label}`}</Button></div>}
      <ErrorText error={error} />
    </Form>
  );
}
