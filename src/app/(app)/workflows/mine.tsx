"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, Clock, Link2, Mail, MessageCircle, Play, Search, ShoppingBag, Users, Zap } from "lucide-react";
import { Button, cn } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

const ICONS = { people: Users, mail: Mail, message: MessageCircle, day: CalendarDays, clock: Clock, order: ShoppingBag, link: Link2, other: Zap };
export type Mine = { id: string; name: string; about: string; on: boolean; tried: boolean; icon: keyof typeof ICONS };
/** Every workflow with its switch. One that nobody has tried yet is tried first: that sends and changes nothing. */
export function MyWorkflows({ items, chosen, manage }: { items: Mine[]; chosen: string | null; manage: boolean }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [find, setFind] = useState<string | null>(null), list = find ? items.filter((x) => `${x.name} ${x.about}`.toLowerCase().includes(find.toLowerCase())) : items;
  const turn = (x: Mine) => void run(async () => { if (!x.on && !x.tried) { const r = await api<{ runId: string }>("/api/workflows", { body: { op: "try", id: x.id, requestId: crypto.randomUUID() } }); return router.push(`/workflows?r=${r.runId}`); } await api("/api/workflows", { body: { op: "status", id: x.id, status: x.on ? "off" : "active" } }); });
  return <section aria-label="My workflows" className="card min-w-0 p-3 sm:p-3.5"><div className="mb-2 flex items-center gap-3 px-1"><h2 className="min-w-0 flex-1 text-lg font-bold">My Workflows ({items.length})</h2><button type="button" aria-label="Search workflows" aria-expanded={find !== null} onClick={() => setFind(find === null ? "" : null)} className="grid size-10 place-items-center rounded-[10px] border border-line hover:border-ember"><Search size={19} aria-hidden /></button></div>
    {find !== null && <input autoFocus className="input mb-2" aria-label="Name of a workflow" placeholder="Search by name" value={find} onChange={(e) => setFind(e.target.value)} />}
    <ul className="max-h-[420px] space-y-2 overflow-y-auto">{list.map((x) => { const I = ICONS[x.icon], here = x.id === chosen; return <li key={x.id} className={cn("flex items-center rounded-[12px] border", here ? "border-ember bg-gradient-to-r from-ember/30 to-ember/5" : "border-line bg-white/[.02] hover:bg-white/[.05]")}>
      <Link href={`/workflows?w=${x.id}`} aria-current={here ? "true" : undefined} className="flex min-w-0 flex-1 items-center gap-3 p-2.5"><span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-[9px]", here ? "text-ember-2" : "border border-line bg-black/20")}><I size={24} strokeWidth={1.7} /></span><span className="min-w-0"><b className="line-clamp-2 text-[15px] font-semibold leading-tight">{x.name}</b><span className="block truncate text-[13px] text-fg/75">{x.about}</span></span></Link>
      {manage && <label className="grid min-h-11 cursor-pointer place-items-center px-3" title={x.on ? "Switch off" : x.tried ? "Switch on" : "Torch tries it out first. Nothing is sent."}><input type="checkbox" role="switch" aria-label={`${x.name} is on`} disabled={busy} checked={x.on} onChange={() => turn(x)} className="switch" /></label>}</li>; })}</ul>
    {!list.length && <p className="px-1 py-3 text-sm text-muted">{items.length ? "No workflow has that name." : "No workflows yet. Take a ready-made one, or make your own."}</p>}<ErrorText error={error} /></section>;
}
/** An active workflow starts for real. Any other one is only tried out. */
export function RunButton({ id, active }: { id: string; active: boolean }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return <><Button size="sm" disabled={busy} title={active ? undefined : "A try-out: nothing is sent or changed"} onClick={() => void run(async () => { const r = await api<{ runId: string }>("/api/workflows", { body: active ? { op: "run", id, note: "", requestId: crypto.randomUUID() } : { op: "try", id, requestId: crypto.randomUUID() } }); router.push(`/workflows?r=${r.runId}`); }, { refresh: false })}><Play size={16} aria-hidden />{active ? "Run" : "Test run"}</Button><ErrorText error={error} /></>;
}
