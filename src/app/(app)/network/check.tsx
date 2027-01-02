"use client";
import { useState } from "react";
import { Badge, Button } from "@/components/ui";
import { ErrorText, useReady } from "@/components/client";
import { KINDS, PAY, WHY } from "@/network/rules";
import type { Queue } from "@/network/network";
import { date, useNetwork } from "./op";

export function Check({ q }: { q: Queue }) {
  const ready = useReady(), waiting = q.listings.filter((l) => l.state === "waiting"), down = q.listings.filter((l) => l.state === "suspended");
  return <div inert={!ready}><h2 className="text-xl font-semibold">Check what people wrote</h2><p className="mt-1 text-muted">Only you, who run this Torch, see this. Contact details and private details are not shown here.</p>
    <section aria-label="Reports" className="mt-8"><h3 className="text-lg font-semibold">Reports ({q.reports.length})</h3>{q.reports.length ? <ul className="mt-2 divide-y divide-line border-y border-line">{q.reports.map((r) => <li key={r.id} className="py-5 [overflow-wrap:anywhere]"><p className="font-medium">{WHY[r.why]}</p><p className="text-sm text-muted">{r.name ?? "Somebody who left"}, {date(r.created_at)}</p>{r.note && <p className="mt-2">{r.note}</p>}<p className="mt-2 whitespace-pre-line border-l-2 border-line pl-4 text-sm">{r.shown}</p>
      <Do acts={[...(r.listing_id && (r.listing_state === "open" || r.listing_state === "waiting") ? [["listing.suspend", "Take the request down", r.listing_id] as Act] : []), ...(r.about_id && !r.suspended ? [["member.suspend", "Suspend this member", r.about_id] as Act] : []), ["report.resolve", "Close the report", r.id]]} /></li>)}</ul> : <p className="mt-2 text-muted">None.</p>}</section>
    <section aria-label="Waiting" className="mt-10"><h3 className="text-lg font-semibold">Waiting ({waiting.length})</h3>{waiting.length ? <ul className="mt-2 divide-y divide-line border-y border-line">{waiting.map((l) => <li key={l.id} className="py-5 [overflow-wrap:anywhere]"><p className="text-sm text-muted">{KINDS[l.kind]}, by {l.by}</p><p className="text-lg font-semibold">{l.title}</p>{l.held.map((h) => <p key={h} className="text-sm text-warn">{h}</p>)}<p className="mt-2 whitespace-pre-line">{l.body}</p><p className="mt-2 text-sm text-muted">{[PAY[l.pay], l.pay_note, l.timing, l.place, l.eligible, `until ${date(l.closes_on)}`].filter(Boolean).join(", ")}</p><Do acts={[["listing.open", "Let it through", l.id, true], ["listing.refuse", "Do not accept", l.id], ["member.suspend", "Suspend this member", l.member]]} /></li>)}</ul> : <p className="mt-2 text-muted">None.</p>}</section>
    {down.length > 0 && <section aria-label="Taken down" className="mt-10"><h3 className="text-lg font-semibold">Taken down in the last 30 days</h3><ul className="mt-2 divide-y divide-line border-y border-line">{down.map((l) => <li key={l.id} className="py-4"><p className="font-medium">{l.title} <Badge tone="bad">Taken down</Badge></p><Do acts={[["listing.open", "Put it back", l.id, true]]} /></li>)}</ul></section>}
    {q.suspended.length > 0 && <section aria-label="Suspended members" className="mt-10"><h3 className="text-lg font-semibold">Suspended members</h3><ul className="mt-2 divide-y divide-line border-y border-line">{q.suspended.map((m) => <li key={m.id} className="py-4"><p className="font-medium">{m.name}</p><p className="text-sm text-muted">{m.why}</p><Do acts={[["member.restore", "Let them back in", m.id, true]]} /></li>)}</ul></section>}</div>;
}
type Act = [op: string, label: string, id: string, now?: boolean];
/** What goes against somebody needs a reason, which they read. */
function Do({ acts }: { acts: Act[] }) {
  const c = useNetwork("/api/system/network"), [a, setA] = useState<Act | null>(null), [why, setWhy] = useState("");
  return <div className="mt-4">{a ? <div className="grid gap-3"><label><span className="label">{a[0] === "report.resolve" ? "What did you decide?" : "Why? The person reads this"}</span><input className="input" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} /></label><div className="flex flex-wrap gap-2"><Button size="sm" disabled={c.busy || why.trim().length < 3} onClick={async () => { if (await c.op(a[0], { id: a[2], why })) { setA(null); setWhy(""); } }}>{a[1]}</Button><Button size="sm" variant="ghost" onClick={() => setA(null)}>Cancel</Button></div></div> : <div className="flex flex-wrap gap-2">{acts.map((x) => <Button key={x[0]} size="sm" variant={x[3] ? "secondary" : "ghost"} disabled={c.busy} onClick={() => (x[3] ? void c.op(x[0], { id: x[2] }) : setA(x))}>{x[1]}</Button>)}</div>}<ErrorText error={c.error} /></div>;
}
