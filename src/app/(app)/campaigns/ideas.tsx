"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ShieldCheck, TrendingUp } from "lucide-react";
import { Button, cn } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import { Thumb } from "@/components/screen";
import { MEASURES, type Measure } from "@/growth/measures";

export type Idea = { id: string | null; title: string; text: string; asset: string | null; chip: string; second: string; details: [string, string][]; href?: string };
export function Ideas({ items, edit }: { items: Idea[]; edit: boolean }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [open, setOpen] = useState<string | null>(null);
  return <><ul className="space-y-2.5">{items.map((i) => { const k = i.id ?? i.title, on = open === k; return <li key={k} className="rounded-[12px] border border-line bg-surface p-3"><div className="flex flex-wrap items-center gap-x-4 gap-y-3"><Thumb asset={i.asset} name={i.title} className="h-14 w-24 shrink-0 rounded-[8px]" /><div className="min-w-0 flex-1 basis-40"><h3 className="break-words font-semibold">{i.title}</h3><p className="line-clamp-2 text-sm text-fg/80">{i.text}</p></div>
      <span className="pill pill-ok !whitespace-normal"><TrendingUp size={15} className="shrink-0" aria-hidden />{i.chip}</span><span className="pill pill-muted"><ShieldCheck size={15} aria-hidden />{i.second}</span>
      <div className="flex w-full gap-2 sm:w-auto"><Button type="button" size="sm" className="flex-1 !border-fg/50 !bg-transparent sm:min-w-28" aria-expanded={on} onClick={() => setOpen(on ? null : k)}>Preview</Button>{edit && <Button type="button" size="sm" variant="primary" className="flex-1 sm:min-w-28" disabled={busy} onClick={() => (i.id ? void run(async () => { const r = await api<{ href?: string }>("/api/proposals", { body: { id: i.id, decision: "approve" } }); router.push(r.href ?? "/missions"); }, { refresh: false }) : router.push(i.href!))}>Use Idea</Button>}</div></div>
    {on && <dl className="mt-3 grid gap-3 border-t border-line pt-3 text-sm sm:grid-cols-2">{i.details.map(([t, d]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="whitespace-pre-wrap break-words text-fg/80">{d}</dd></div>)}</dl>}</li>; })}</ul><ErrorText error={error} /></>;
}
export function GoalForm({ kind, id, name, now }: { kind: "ad" | "post"; id: string; name: string; now: { measure: Measure; target: number } | null }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [m, setM] = useState<Measure>(now?.measure ?? "leads"), [t, setT] = useState(now ? String(now.target) : ""), send = (target: number | null) => void run(async () => { await api("/api/growth", { body: { op: "goal", kind, id, measure: m, target } }); router.push("/campaigns"); router.refresh(); }, { refresh: false });
  return <Form className={cn("card flex flex-wrap items-end gap-3 p-4")} onSubmit={(e) => { e.preventDefault(); send(Number(t)); }}><h2 className="w-full text-lg font-bold">Goal for {name}</h2><label className="min-w-0 flex-1 basis-32"><span className="label">How many?</span><input className="input" type="number" inputMode="numeric" min="1" max="100000000" step="1" required value={t} onChange={(e) => setT(e.target.value)} /></label><label className="flex-1 basis-44"><span className="label">Of what?</span><select className="input" value={m} onChange={(e) => setM(e.target.value as Measure)}>{Object.entries(MEASURES).filter(([k]) => kind === "post" || k !== "posts").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><Button type="submit" variant="primary" disabled={busy || !(Number(t) > 0)}>Save goal</Button>{now && <Button type="button" disabled={busy} onClick={() => send(null)}>Remove it</Button>}<Button asChild variant="ghost"><Link href="/campaigns">Close</Link></Button><div className="w-full"><ErrorText error={error} /></div></Form>;
}
