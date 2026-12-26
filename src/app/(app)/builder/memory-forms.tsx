"use client";
import { useState } from "react";
import type { NoteKind } from "@/agents/own-memory";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

export type NoteView = { id: string; kind: NoteKind; content: string; times: number };
const FROM: Record<NoteKind, string> = { owner: "You told it", feedback: "Your opinion of an answer", refused: "You said no", approved: "You said yes", lesson: "It noted this itself" };

function useOp(agentId: string) {
  const api = useApi(), { run, busy, error } = useAction();
  return { busy, error, op: (body: Record<string, unknown>, after?: () => void) => void run(async () => { await api("/api/builder", { body: { id: agentId, ...body } }); after?.(); }, { refresh: true }) };
}
export function Memory({ agentId, name, on, days, notes, work, manage }: { agentId: string; name: string; on: boolean; days: number; notes: NoteView[]; work: number; manage: boolean }) {
  const { op, busy, error } = useOp(agentId), [text, setText] = useState("");
  const told = notes.filter((n) => n.kind === "owner"), learned = notes.filter((n) => n.kind !== "owner");
  const list = (l: NoteView[]) => <ul className="divide-y divide-line">{l.map((n) => <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
    <span className="min-w-0 flex-1 basis-56 break-words">{n.content}{n.kind !== "owner" && <span className="block text-sm text-muted">{FROM[n.kind]}{n.times > 1 ? `, ${n.times} times` : ""}</span>}</span>
    {manage && <span className="flex gap-2">{n.kind !== "owner" && n.kind !== "approved" && <Button size="sm" disabled={busy} onClick={() => op({ op: "memory.keep", noteId: n.id })}>Always keep</Button>}<Button size="sm" disabled={busy} aria-label={`Forget: ${n.content.slice(0, 60)}`} onClick={() => op({ op: "memory.forget", noteId: n.id })}>Forget</Button></span>}</li>)}</ul>;
  return <div className="space-y-6">
    {!on && <p>Its memory is off. It starts every task fresh and learns nothing new.</p>}
    <section><h3 className="font-semibold">From you</h3>{told.length ? list(told) : <p className="text-muted">Nothing yet. It keeps these in mind for every task.</p>}
      {manage && on && <Form className="mt-2 grid gap-2" onSubmit={(e) => { e.preventDefault(); op({ op: "memory.tell", text }, () => setText("")); }}><label className="label">Tell it something<input className="input" maxLength={300} placeholder="We do not deliver on Sundays" value={text} onChange={(e) => setText(e.target.value)} /></label><div><Button size="sm" variant="primary" disabled={busy || text.trim().length < 3}>Remember this</Button></div></Form>}</section>
    <section><h3 className="font-semibold">Learned by itself</h3>{learned.length ? list(learned) : <p className="text-muted">Nothing yet. It learns from your decisions, your opinion of its answers and its own work.</p>}
      {work > 0 && <p className="mt-2 text-sm text-muted">It can also look back at {work === 1 ? "one earlier answer" : `${work.toLocaleString("en")} earlier answers`} under Recent work.</p>}</section>
    {manage && <section className="grid gap-3"><label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={on} disabled={busy} onChange={(e) => op({ op: "memory.set", on: e.target.checked, days })} />Let {name} remember</label>
      <label className="label max-w-60">Forget what it learned after<select className="input" value={days} disabled={busy} onChange={(e) => { if (Number(e.target.value) > days || confirm("Older lessons and older answers are deleted tonight. This cannot be undone.")) op({ op: "memory.set", on, days: Number(e.target.value) }); }}><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>One year</option></select></label>
      {(notes.length > 0 || work > 0) && <div><Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm(`Delete everything ${name} remembers, also what you told it and its record of recent work? This cannot be undone.`)) op({ op: "memory.clear" }); }}>Forget everything</Button></div>}</section>}
    <ErrorText error={error} />
  </div>;
}
export function ForgetWork({ agentId, runId }: { agentId: string; runId: string }) {
  const { op, busy, error } = useOp(agentId);
  return <><Button size="sm" disabled={busy} onClick={() => { if (confirm("Delete this answer and what it learned from it?")) op({ op: "memory.forget", runId }); }}>Forget</Button><ErrorText error={error} /></>;
}
