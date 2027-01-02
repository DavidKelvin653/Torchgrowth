"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import { CURRENCIES, plain, toMinor } from "@/lib/minor";
import type { Term } from "@/joint/offer";

const sum = (v: string) => { const n = toMinor(v); if (n === null) throw new Error("Write the amount in numbers, such as 250,000"); return n; };
export function NewMission({ launches }: { launches: { id: string; name: string; currency: string | null }[] }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [l, setL] = useState(launches[0]!.id), fixed = launches.find((x) => x.id === l)?.currency;
  return <Form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void run(async () => { const r = await api<{ id: string }>("/api/joint", { body: { op: "create", launchId: l, currency: fixed ?? f.get("currency"), target: sum(String(f.get("target"))), maxSpend: sum(String(f.get("max") || "0")) } }); router.push(`/joint?m=${r.id}`); }, { refresh: false }); }}>
    <label className="label">Launch<select className="input mt-1.5" value={l} onChange={(e) => setL(e.target.value)}>{launches.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    {fixed ? <p className="self-end pb-3 text-sm text-muted">Amounts in {fixed}, the currency of its product</p> : <label className="label">Currency<select name="currency" className="input mt-1.5">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>}
    <label className="label">Sales you hope for<input name="target" className="input mt-1.5" inputMode="decimal" required /></label>
    <label className="label">Most it may cost (empty is nothing)<input name="max" className="input mt-1.5" inputMode="decimal" /></label>
    <div className="sm:col-span-2"><Button variant="primary" disabled={busy}>Create mission</Button><p className="mt-2 text-sm text-muted">It runs for 60 days; you can change that. A limit is not permission to spend: Torch spends nothing.</p><ErrorText error={error} /></div>
  </Form>;
}
export function Goals({ id, target, max, endsOn }: { id: string; target: number; max: number; endsOn: string }) {
  const api = useApi(), { run, busy, error } = useAction();
  return <Form className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_1fr_11rem_auto]" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void run(async () => { await api("/api/joint", { body: { op: "change", id, target: sum(String(f.get("target"))), maxSpend: sum(String(f.get("max") || "0")), endsOn: f.get("ends") } }); }); }}>
    <label className="label">Sales you hope for<input name="target" className="input mt-1.5" inputMode="decimal" required defaultValue={plain(target)} /></label><label className="label">Most it may cost<input name="max" className="input mt-1.5" inputMode="decimal" defaultValue={plain(max)} /></label><label className="label">Last day<input name="ends" type="date" className="input mt-1.5" required defaultValue={endsOn} /></label><Button disabled={busy}>Save goals</Button><div className="sm:col-span-4"><ErrorText error={error} /></div>
  </Form>;
}
/** The prices and costs on the screen go with the yes, so a yes can never cover others. */
export function ApproveOffer({ id, terms, room, free, discount, keep, again }: { id: string; terms: Term[]; room: number | null; free: number | null; discount: number; keep: number; again: boolean }) {
  const api = useApi(), { run, busy, error } = useAction(), most = room ?? 90;
  return <Form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void run(async () => { await api("/api/joint", { body: { op: "offer", id, seen: terms, maxDiscount: Number(f.get("discount")), minStock: free === null ? 0 : Number(f.get("keep")) } }); }); }}>
    <label className="label">Biggest discount, %<input name="discount" type="number" min={0} max={most} required defaultValue={Math.min(discount, most)} className="input mt-1.5 w-32" /></label>
    {free !== null && <label className="label">Pause when fewer are left than<input name="keep" type="number" min={0} max={free} required defaultValue={Math.min(keep, free)} className="input mt-1.5 w-32" /></label>}
    <Button variant={again ? "secondary" : "primary"} disabled={busy}>{again ? "Save new limits" : "Approve the offer"}</Button><div className="w-full"><ErrorText error={error} /></div>
  </Form>;
}
export function Share({ id, people }: { id: string; people: { id: string; email: string; on: boolean }[] }) {
  const api = useApi(), { run, busy, error } = useAction();
  return <><ul className="mt-3 divide-y divide-line border-y border-line">{people.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 py-3"><span className="min-w-0 flex-1 truncate">{p.email}</span><Button size="sm" disabled={busy} variant={p.on ? "ghost" : "secondary"} aria-label={`${p.on ? "Stop sharing with" : "Share with"} ${p.email}`} onClick={() => void run(async () => { await api("/api/joint", { body: { op: "share", id, user: p.id, on: !p.on } }); })}>{p.on ? "Stop sharing" : "Share"}</Button></li>)}</ul><ErrorText error={error} /></>;
}
/** Two things that belong to somebody else: a complaint, and an offer to work together. */
export function PassOn({ id, people, live }: { id: string; people: { id: string; name: string }[]; live: boolean }) {
  const api = useApi(), { run, busy, error } = useAction(), [what, setWhat] = useState<"complaint" | "partner" | null>(null), [done, setDone] = useState<string | null>(null);
  return <div className="mt-3"><div className="flex flex-wrap gap-2">{people.length > 0 && <Button size="sm" aria-expanded={what === "complaint"} onClick={() => { setDone(null); setWhat(what === "complaint" ? null : "complaint"); }}>Pass on a complaint</Button>}{live && <Button size="sm" aria-expanded={what === "partner"} onClick={() => { setDone(null); setWhat(what === "partner" ? null : "partner"); }}>Pass on a partner</Button>}</div>
    {what && <Form key={what} className="mt-4 grid gap-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), v = (k: string) => String(f.get(k) ?? ""); void run(async () => { const r = await api<{ known?: boolean }>("/api/joint", { body: what === "complaint" ? { op: what, id, contactId: v("who"), what: v("what"), urgent: f.get("urgent") === "on" } : { op: what, id, name: v("who"), website: v("website"), what: v("what") } }); setDone(what === "complaint" ? "Support has it now." : r.known ? "Partnerships knows them already. It is linked here now." : "It waits in Partnerships."); setWhat(null); }); }}>
      {what === "complaint" ? <label className="label">Which customer?<select name="who" className="input mt-1.5" required>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label> : <><label className="label">Who is it?<input name="who" className="input mt-1.5" required minLength={2} maxLength={120} /></label><label className="label">Their website, if you know it<input name="website" className="input mt-1.5" maxLength={300} /></label></>}
      <label className="label">{what === "complaint" ? "What went wrong?" : "What do they offer?"}<textarea name="what" className="input mt-1.5" rows={3} required minLength={3} maxLength={what === "complaint" ? 2000 : 700} /></label>{what === "complaint" && <label className="flex min-h-11 items-center gap-3"><input type="checkbox" name="urgent" className="size-5 shrink-0" /> It is urgent</label>}
      <div><Button variant="primary" disabled={busy}>Pass it on</Button></div></Form>}{done && <p role="status" className="mt-2 text-sm text-ok">{done}</p>}<ErrorText error={error} /></div>;
}
export function GiveTo({ id, team, now }: { id: string; team: { id: string; email: string }[]; now: string | null }) {
  const api = useApi(), { run, busy, error } = useAction();
  return <><label className="mt-2 block"><span className="sr-only">Who answers for it</span><select className="input max-w-md" disabled={busy} value={now ?? ""} onChange={(e) => { const user = e.target.value; if (user) void run(async () => { await api("/api/joint", { body: { op: "give", id, user } }); }); }}>{!now && <option value="">Nobody</option>}{team.map((p) => <option key={p.id} value={p.id}>{p.email}</option>)}</select></label><ErrorText error={error} /></>;
}
