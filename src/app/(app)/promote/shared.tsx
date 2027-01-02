"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Copy, EllipsisVertical, Pause, Pencil, Play, Sparkles, Square, Trash2 } from "lucide-react";
import { Button, cn } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import { cash, type Campaign, type State } from "@/ads/rules";

export const TONE: Record<State, string> = { running: "border-ok/40 bg-ok/15 text-ok", launching: "border-info/40 bg-info/10 text-info", paused: "border-warn/40 bg-warn/15 text-warn", ready: "border-info/40 bg-info/10 text-info", draft: "border-line bg-elevated text-muted", ended: "border-line bg-elevated text-muted", failed: "border-bad/40 bg-bad/10 text-bad" };
export const SHORT: Record<State, string> = { running: "Running", launching: "Starting", paused: "Paused", ready: "To place", draft: "Draft", ended: "Ended", failed: "Did not start" };
export function StateChip({ state }: { state: State }) { const I = state === "running" ? Play : state === "paused" ? Pause : null; return <span className={cn("inline-flex min-h-7 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold", TONE[state])}>{I && <I size={12} fill="currentColor" aria-hidden />}{SHORT[state]}</span>; }

export function usePromote() {
  const api = useApi(), router = useRouter(), a = useAction();
  return { ...a, send: (op: string, body: Record<string, unknown> = {}, then?: (r: Record<string, unknown>) => void) => void a.run(async () => { const r = await api<Record<string, unknown>>("/api/promote", { body: { op, ...body } }); then?.(r); }), router };
}

/** Everything one campaign allows, by its state and by who is looking. */
export function CampaignMenu({ c, can }: { c: Pick<Campaign, "id" | "name" | "state" | "channel">; can: { edit: boolean; own: boolean } }) {
  const { send, busy, error, router } = usePromote(), [open, setOpen] = useState<{ right: number; top: number } | null>(null), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const off = () => setOpen(null), d = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) off(); }, k = (e: KeyboardEvent) => { if (e.key === "Escape") off(); }; document.addEventListener("mousedown", d); document.addEventListener("keydown", k); const y = ref.current?.getBoundingClientRect().top, moved = () => { if (ref.current?.getBoundingClientRect().top !== y) off(); }; window.addEventListener("scroll", moved, { capture: true, passive: true }); return () => { window.removeEventListener("scroll", moved, { capture: true }); document.removeEventListener("mousedown", d); document.removeEventListener("keydown", k); }; }, [open]);
  if (!can.edit) return null; const draft = c.state === "draft" || c.state === "failed", go = (op: string, ask?: string, then?: (r: Record<string, unknown>) => void) => { if (ask && !confirm(ask)) return; setOpen(null); send(op, { id: c.id }, then); };
  const items: [string, typeof Pause, () => void, boolean?][] = [
    ...(draft ? [["Edit Campaign", Pencil, () => router.push(`/promote/${c.id}`)] as [string, typeof Pause, () => void]] : []), ["Duplicate", Copy, () => go("copy", undefined, (r) => router.push(`/promote/${String(r.id)}`))],
    ...(c.state === "running" || c.state === "launching" ? [["Pause", Pause, () => go("pause")] as [string, typeof Pause, () => void]] : []), ...(c.state === "paused" && can.own ? [["Resume", Play, () => go("resume", `Start “${c.name}” again? It spends until its last day or its total, whichever comes first.`)] as [string, typeof Pause, () => void]] : []),
    ...(["running", "paused", "ready"].includes(c.state) && can.own ? [["End it", Square, () => go("end", `End “${c.name}” for good?`), true] as [string, typeof Pause, () => void, boolean]] : []), ...(draft || c.state === "ended" ? [["Delete", Trash2, () => go("remove", `Delete “${c.name}” and its numbers from Torch?`, () => router.push("/promote?view=campaigns")), true] as [string, typeof Pause, () => void, boolean]] : []),
  ];
  return <div ref={ref} className="relative flex items-center justify-end gap-1 lg:gap-0">
    <Link href={`/promote/${c.id}`} aria-label={`Open ${c.name}`} className="hidden size-9 place-items-center rounded-[10px] text-fg/85 hover:bg-elevated 2xl:grid"><Pencil size={17} aria-hidden /></Link>
    {c.state === "running" && <button type="button" disabled={busy} aria-label={`Pause ${c.name}`} onClick={() => go("pause")} className="grid size-11 place-items-center rounded-[10px] text-muted hover:bg-elevated hover:text-fg lg:hidden lg:size-9 2xl:grid"><Pause size={17} fill="currentColor" aria-hidden /></button>}
    <button type="button" disabled={busy} aria-haspopup="menu" aria-expanded={Boolean(open)} aria-label={`More for ${c.name}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOpen(open ? null : { right: Math.max(8, document.documentElement.clientWidth - r.right), top: Math.min(r.bottom + 4, innerHeight - items.length * 44 - 20) }); }} className={cn("grid size-11 place-items-center rounded-[10px] border lg:size-9 border-transparent text-muted hover:bg-elevated hover:text-fg", open && "border-ember/60 text-fg")}><EllipsisVertical size={19} aria-hidden /></button>
    {open && <div role="menu" style={open} className="fixed z-50 w-48 rounded-[14px] border border-ember/40 bg-surface p-1.5 shadow-2xl">{items.map(([l, I, f, bad]) => <button key={l} type="button" role="menuitem" onClick={f} className={cn("flex min-h-11 w-full items-center gap-3 rounded-[10px] px-3 text-left text-sm hover:bg-elevated", bad && "text-bad")}><I size={16} aria-hidden />{l}</button>)}</div>}
    {error && <div className="absolute right-0 top-12 z-40 w-64"><ErrorText error={error} /></div>}
  </div>;
}

/** Three answers; Torch writes the rest. */
export function CreateForm({ products, posts, currency, first, creative }: { /** An ad made in the Ad Creative Generator. */ creative?: { id: string; headline: string; asset: string } | null; /** Chosen on another page. */ first?: string; products: { id: string; name: string }[]; posts: { id: string; caption: string }[]; currency: string }) {
  const { send, busy, error, router } = usePromote(), [what, setWhat] = useState(first ?? products[0]?.id ?? ""), [total, setTotal] = useState(""), [days, setDays] = useState("7"), n = Number(total), d = Number(days), post = what.startsWith("post:");
  return <Form className="card max-w-2xl p-5" onSubmit={(e) => { e.preventDefault(); send("prepare", { ...(creative ? { creativeId: creative.id } : {}), productId: post || !what ? null : what, postId: post ? what.slice(5) : null, total: n, days: d, ...(post || what ? {} : { currency }) }, (r) => router.push(`/promote/${String(r.id)}`)); }}>
    <h2 className="text-lg font-semibold">Create campaign</h2><p className="mt-1 text-sm text-muted">{creative ? "Torch uses the ad you chose and fills in the rest. You check it and say yes." : "Torch writes two ads, makes the pictures and fills in the rest. You check it and say yes."}</p>
    {creative ? <div className="mt-4 flex items-center gap-3"><img src={`/api/assets/${creative.asset}/file`} alt="" className="size-20 rounded-[10px] object-cover" /><b className="min-w-0 font-semibold">{creative.headline}</b></div> : <>
    <label className="mt-5 block"><span className="label">What should people see?</span><select className="input" value={what} onChange={(e) => setWhat(e.target.value)}>{products.length > 0 && <optgroup label="Products">{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}{posts.length > 0 && <optgroup label="Published on Facebook">{posts.map((p) => <option key={p.id} value={`post:${p.id}`}>{p.caption}</option>)}</optgroup>}<option value="">Something else</option></select></label></>}
    <div className="mt-4 grid gap-4 sm:grid-cols-2"><label><span className="label">All it may ever spend</span><input className="input" type="number" inputMode="decimal" min="1" step="0.01" required value={total} onChange={(e) => setTotal(e.target.value)} /></label>
      <label><span className="label">For how many days?</span><select className="input" value={days} onChange={(e) => setDays(e.target.value)}>{[3, 5, 7, 10, 14, 21, 30].map((x) => <option key={x}>{x}</option>)}</select></label></div>
    <p className="mt-3 min-h-5 text-sm text-muted">{n > 0 ? `About ${(n / d).toLocaleString("en-GB", { maximumFractionDigits: 2 })} a day. Nothing is spent until you approve it.` : ""}</p>
    <Button type="submit" variant="primary" className="mt-3 w-full sm:w-auto" disabled={busy}>{busy ? "Writing the ads…" : "Prepare my ads"}</Button><ErrorText error={error} />
  </Form>;
}

export function EngineSwitch({ engine, currency, can }: { engine: { total: number; currency: string; days: number } | null; currency: string; can: boolean }) {
  const { send, busy, error } = usePromote(), [ask, setAsk] = useState(false), [total, setTotal] = useState(""), [days, setDays] = useState("7");
  return <div className="min-w-0 rounded-[14px] border border-ember/50 bg-gradient-to-r from-ember/15 to-transparent px-4 py-2.5">
    <label className="flex min-h-11 items-center gap-4"><Sparkles size={28} strokeWidth={1.7} className="shrink-0 text-ember-2" aria-hidden /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ember-2">AI Growth Engine</span><span className="block text-xs text-muted">{engine ? `Prepares a ${cash(engine.total, engine.currency)} draft when nothing runs` : "Prepares the next campaign by itself"}</span></span>
      <input type="checkbox" role="switch" aria-label="AI Growth Engine" className="peer sr-only" disabled={busy || !can} checked={Boolean(engine) || ask} onChange={(e) => { if (e.target.checked) setAsk(true); else if (engine) send("engine", { on: false }); else setAsk(false); }} /><span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full border border-line bg-elevated transition-colors after:absolute after:left-1 after:top-1 after:size-[18px] after:rounded-full after:bg-muted after:transition-transform peer-checked:border-ember peer-checked:bg-ember peer-checked:after:translate-x-5 peer-checked:after:bg-white peer-focus-visible:outline-2 peer-focus-visible:outline-ember peer-disabled:opacity-50" /></label>
    {ask && !engine && <Form className="mt-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); send("engine", { on: true, total: Number(total), currency, days: Number(days) }, () => setAsk(false)); }}><p className="mb-2 max-w-sm text-sm">When nothing runs, Torch prepares a draft for your next product. Every draft still waits for your yes.</p><div className="flex flex-wrap items-end gap-2"><label><span className="label">Total for each, {currency}</span><input className="input !w-32" type="number" min="1" step="0.01" required value={total} onChange={(e) => setTotal(e.target.value)} /></label><label><span className="label">Days</span><input className="input !w-20" type="number" min="1" max="30" required value={days} onChange={(e) => setDays(e.target.value)} /></label><Button type="submit" variant="primary" disabled={busy}>Switch on</Button></div></Form>}
    <ErrorText error={error} /></div>;
}

export function SavedAudiences({ list, edit, open }: { /** Where one is opened, its id follows. */ open?: string; list: { id: string; name: string; text: string }[]; edit: boolean }) {
  const { send, busy, error } = usePromote(); if (!list.length) return <p className="text-muted">No audiences saved yet. Build one in the Targeting Assistant, or tap “Save for later” under the people of a campaign.</p>;
  return <><ul className="divide-y divide-line">{list.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-3 py-3"><span className="min-w-0 flex-1"><b className="font-semibold">{open ? <Link href={`${open}${a.id}`} className="hover:text-ember">{a.name}</Link> : a.name}</b><span className="block text-sm text-muted">{a.text}</span></span>{edit && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm(`Remove “${a.name}”? Campaigns keep their own copy.`)) send("audience.remove", { id: a.id }); }}>Remove</Button>}</li>)}</ul><ErrorText error={error} /></>;
}
export const OpenLink = ({ id, children }: { id: string; children: React.ReactNode }) => <Link href={`/promote/${id}`} className="font-semibold hover:text-ember">{children}</Link>;
