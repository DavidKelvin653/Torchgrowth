"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import type { Mission } from "@/listen/listen";
import type { Measured } from "@/listen/outcomes";
import { date } from "./listen";
import { useListen } from "./op";

const steps = (address: string) => `Please count two things on our website, only for people who agreed to be counted.

1. Somebody who agreed opens the page: the address has ?tg_click=... in it. Keep that value.
2. The same person reaches our goal for the first time.

Each time, send this from the server, never from the page itself:

POST ${address}
Content-Type: application/json

{"event": "visit", "id": "a-random-code-for-this-person", "click": "the tg_click value", "consent": true}
{"event": "success", "id": "a-random-code-for-this-installation", "click": "the tg_click value", "consent": true}

Never send names, phone numbers or email addresses. Keep the address secret.`;
const pct = (n: number) => `${(n * 100).toFixed(1).replace(/\.0$/, "")}%`;

/** What the business's own website counted, for people who agreed there. Goal and time are fixed before the first one. */
export function Measure({ m, r, can }: { m: Mission; r: Measured | null; can: { decide: boolean } }) {
  const c = useListen(), [form, setForm] = useState<{ goal: string; basis: string; url: string } | null>(null), [address, setAddress] = useState<string | null>(null), [copied, setCopied] = useState("");
  const copy = (what: string, text: string) => void navigator.clipboard.writeText(text).then(() => setCopied(what)), head = <h2 className="mt-8 text-lg font-semibold">Measured results</h2>;
  const secret = address && <div className="mt-4 border-l-2 border-ember pl-4"><p className="font-medium">Give this to whoever looks after your website</p><p className="text-sm text-muted">The secret address in it is shown only now.</p><pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[10px] bg-elevated p-3 text-xs">{steps(address)}</pre><Button size="sm" className="mt-3" onClick={() => copy("steps", steps(address))}>{copied === "steps" ? "Copied" : "Copy it all"}</Button></div>;
  if (!r) return <section>{head}{form ? <Form className="mt-3 grid gap-4" onSubmit={async (e) => { e.preventDefault(); const d = await c.op("measure.start", { id: m.id, ...form }); if (d?.address) { setAddress(d.address); setForm(null); } }}>
    {([["goal", "What counts as a success?", "text", "For example: first order"], ["url", "Which page do people come to?", "url", "https://"], ["basis", "Where do they agree to be counted?", "text", "For example: the cookie notice on our website"]] as const).map(([k, l, type, hint]) => <label key={k}><span className="label">{l}</span><input className="input" type={type} required maxLength={k === "url" ? 1000 : 200} placeholder={hint} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>)}
    <p className="text-sm text-muted">A success counts within seven days of the first visit. Goal and time cannot change once counting begins.</p><div className="flex flex-wrap gap-3"><Button variant="primary" disabled={c.busy}>Begin counting</Button><Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button></div><ErrorText error={c.error} /></Form>
    : <><p className="mt-1 text-muted">Your website can count who comes from your answers and who reaches the goal, if they agreed.</p>{can.decide && m.state !== "ended" && <Button className="mt-3" onClick={() => setForm({ goal: m.success, url: "", basis: "" })}>Count on my website</Button>}</>}</section>;
  const rows: [string, number, string?][] = [["Visitors whose seven days are over", r.ripe], ["Of them, reached the goal", r.reached], ["Visitors whose seven days still run", r.visitors - r.ripe, r.early ? `${r.early} of them reached it already` : undefined], ["Reached it after the seven days", r.late], ["Reached it, but not linked to a visit", r.unlinked, "Never added to the rate"], ["Visitors from elsewhere", r.otherVisits], ["Did not agree", r.noConsent, "Only counted, nothing about them is kept"], ["Sent twice, counted once", r.repeats]];
  return <section>{head}<p className="mt-1">{r.goal}</p>
    <p className="mt-3 text-3xl font-semibold tabular-nums">{r.rate === null ? "No rate yet" : pct(r.rate)}</p><p className="text-sm text-muted">{r.rate !== null ? `${r.reached} of ${r.ripe} visitors who agreed, within seven days.${r.ripe < 100 ? " These are few people, so the next ones can change it a lot." : ""}` : r.visitors ? "The first visitors are still within their seven days." : `No visitor who agreed has been counted. ${r.clicks ? `The link was opened ${r.clicks} times, which does not say by how many people.` : ""}`}</p>
    {r.link && !r.stopped && <div className="mt-4"><p className="label">Put this link in your answers</p><div className="flex flex-wrap items-center gap-3"><code className="min-w-0 break-all">{r.link}</code><Button size="sm" onClick={() => copy("link", r.link!)}>{copied === "link" ? "Copied" : "Copy the link"}</Button></div></div>}
    {secret}<details className="mt-4"><summary className="min-h-11 cursor-pointer py-2.5 font-medium">All the numbers</summary><dl className="divide-y divide-line border-y border-line">{rows.map(([l, n, more]) => <div key={l} className="flex items-baseline justify-between gap-4 py-2.5"><dt className="min-w-0">{l}{more && <span className="block text-sm text-muted">{more}</span>}</dt><dd className="font-semibold tabular-nums">{n}</dd></div>)}</dl><p className="mt-2 text-sm text-muted">{[`Counted since ${date(r.since)}`, r.stopped && `stopped on ${date(r.stopped)}`, r.heard ? `last heard from your website on ${date(r.heard)}` : "nothing has arrived from your website yet", `people agree here: ${r.basis}`].filter(Boolean).join(", ")}.</p></details>
    {can.decide && <div className="mt-3 flex flex-wrap gap-3">{!r.stopped && <><Button size="sm" disabled={c.busy} onClick={async () => { if (!r.heard || confirm("Make a new secret address? The old one stops working at once.")) { const d = await c.op("measure.key", { id: m.id }); if (d?.address) setAddress(d.address); } }}>New secret address</Button><Button size="sm" disabled={c.busy} onClick={() => { if (confirm("Stop counting? The numbers stay.")) { setAddress(null); void c.op("measure.stop", { id: m.id }); } }}>Stop counting</Button></>}<Button size="sm" variant="ghost" disabled={c.busy} onClick={() => { if (confirm("Delete these counts for good?")) { setAddress(null); void c.op("measure.remove", { id: m.id }); } }}>Delete the counts</Button></div>}<ErrorText error={c.error} /></section>;
}
