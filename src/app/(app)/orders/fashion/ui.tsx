"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { useOrders } from "../ui";

const L = "label !mb-0", PACK = "/api/packs";
export function PackForm({ s, added }: { s: { steps: string[]; depositPercent: number }; added: boolean }) {
  const { op, busy, error, setError } = useOrders(PACK), router = useRouter(), [steps, setSteps] = useState(s.steps.join("\n")), [pct, setPct] = useState(String(s.depositPercent)), [saved, setSaved] = useState(false);
  return <Form className="mt-6 grid max-w-xl gap-5" onChange={() => setSaved(false)} onSubmit={(e) => { e.preventDefault(); if (!/^\d{1,3}$/.test(pct.trim()) || Number(pct) > 100) return setError("The deposit must be a whole number from 0 to 100"); void op("fashion", { settings: { steps: steps.split("\n").map((x) => x.trim()).filter(Boolean), depositPercent: Number(pct) } }).then((r) => { if (r) { setSaved(true); router.refresh(); } }); }}>
    <label className={L}>Stages of your work, one on each line<textarea rows={5} className="input mt-1.5" value={steps} onChange={(e) => setSteps(e.target.value)} /></label>
    <p className="-mt-3 text-sm text-muted">They come between &ldquo;Confirmed&rdquo; and &ldquo;Ready&rdquo;. The customer sees the stage on their order page.</p>
    <label className={L}>Usual deposit, in percent<input inputMode="numeric" className="input mt-1.5 !block !w-28" value={pct} onChange={(e) => setPct(e.target.value)} /></label>
    <p className="-mt-3 text-sm text-muted">Filled in on every new order. You can change it for one order.</p>
    <div className="flex items-center gap-3"><Button variant="primary" disabled={busy}>{added ? "Save" : "Add the fashion pack"}</Button>{saved && added && <span role="status" className="text-sm text-muted">Saved</span>}</div><ErrorText error={error} /></Form>;
}
export function Samples({ n }: { n: number }) {
  const { op, busy, error } = useOrders(PACK);
  return <div className="mt-3">{n ? <Button disabled={busy} onClick={() => void op("samples.remove")}>Remove {n} example{n === 1 ? "" : "s"}</Button> : <Button disabled={busy} onClick={() => void op("samples.add")}>Add 3 example orders</Button>}<ErrorText error={error} /></div>;
}

type S = { unit: "in" | "cm"; sizes: { name: string; value: number }[]; note: string };
const USUAL = ["Chest or bust", "Waist", "Hips", "Shoulder", "Sleeve", "Neck", "Top length", "Trouser or skirt length", "Thigh"];
export function SizesForm({ contactId, s, edits }: { contactId: string; s: S | null; edits: boolean }) {
  const { op, busy, error, setError } = useOrders(PACK), [unit, setUnit] = useState(s?.unit ?? "in"), [note, setNote] = useState(s?.note ?? ""), [saved, setSaved] = useState(false);
  const [rows, setRows] = useState([...USUAL.map((name) => ({ name, value: "", own: false })), ...(s?.sizes ?? []).filter((x) => !USUAL.includes(x.name)).map((x) => ({ name: x.name, value: "", own: true }))].map((r) => ({ ...r, value: String(s?.sizes.find((x) => x.name === r.name)?.value ?? "") })));
  const set = (n: number, x: object) => setRows(rows.map((r, k) => (k === n ? { ...r, ...x } : r)));
  const save = () => {
    const filled = rows.filter((r) => r.value.trim() && r.name.trim()), sizes = filled.map((r) => ({ name: r.name.trim(), value: Number(r.value.replace(",", ".")) }));
    if (sizes.some((x) => !(x.value >= 0.5 && x.value <= 400))) return setError("Use numbers such as 34 or 34.5");
    void op("sizes", { sizes: { contactId, unit, sizes, note: note.trim() || null } }).then((r) => setSaved(Boolean(r)));
  };
  return <Form className="mt-2 grid gap-3" onChange={() => setSaved(false)} onSubmit={(e) => { e.preventDefault(); save(); }}><fieldset disabled={!edits} className="grid gap-3">
    <label className={L}>Measured in<select className="input mt-1.5 !block !w-40" value={unit} onChange={(e) => setUnit(e.target.value as "in")}><option value="in">Inches</option><option value="cm">Centimetres</option></select></label>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{rows.map((r, n) => (r.own ? <div key={n} className="grid gap-1.5"><input aria-label="Name of the measurement" maxLength={40} placeholder="Name" className="input" value={r.name} onChange={(e) => set(n, { name: e.target.value })} /><input aria-label={`Value of ${r.name || "the measurement"}`} inputMode="decimal" className="input" value={r.value} onChange={(e) => set(n, { value: e.target.value })} /></div> : <label key={n} className={L}>{r.name}<input inputMode="decimal" className="input mt-1.5" value={r.value} onChange={(e) => set(n, { value: e.target.value })} /></label>))}</div>
    <label className={L}>Fit notes<textarea rows={2} maxLength={500} placeholder="Loose at the waist" className="input mt-1.5" value={note} onChange={(e) => setNote(e.target.value)} /></label></fieldset>
    {edits && <div className="flex flex-wrap items-center gap-2"><Button variant="primary" disabled={busy}>Save measurements</Button><Button type="button" disabled={rows.length >= 30} onClick={() => setRows([...rows, { name: "", value: "", own: true }])}>Add another</Button>{saved && <span role="status" className="text-sm text-muted">Saved</span>}</div>}<ErrorText error={error} /></Form>;
}

type R = { id: string; title: string; body: string };
export function QuickReplies({ replies, manage }: { replies: R[]; manage: boolean }) {
  const { op, busy, error } = useOrders(PACK), empty = { id: "", title: "", body: "" }, [f, setF] = useState<R | null>(null);
  return <section><h2 className="text-lg font-semibold">Quick replies</h2><p className="mt-1 max-w-prose text-sm text-muted">Ready answers you can pick in a chat, check and send. Write {"{{first_name}}"} for the customer&apos;s name and put anything you still have to fill in between [brackets].</p>
    {replies.length > 0 && <ul className="mt-3 max-w-2xl divide-y divide-line">{replies.map((r) => <li key={r.id} className="flex items-start gap-3 py-3"><span className="min-w-0 flex-1"><span className="block font-medium">{r.title}</span><span className="block whitespace-pre-line break-words text-sm text-muted">{r.body}</span></span>{manage && <><Button size="sm" aria-label={`Edit ${r.title}`} onClick={() => setF(r)}>Edit</Button><Button size="sm" aria-label={`Remove ${r.title}`} disabled={busy} onClick={() => { if (confirm(`Remove "${r.title}"?`)) void op("reply.remove", { id: r.id }); }}>Remove</Button></>}</li>)}</ul>}
    {manage && (f ? <Form className="mt-4 grid max-w-2xl gap-3" onSubmit={(e) => { e.preventDefault(); void op("reply.save", { reply: { id: f.id || null, title: f.title, body: f.body } }).then((r) => { if (r) setF(null); }); }}><label className={L}>Name<input required maxLength={60} className="input mt-1.5" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label><label className={L}>Reply<textarea required rows={4} maxLength={1000} className="input mt-1.5" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label><div className="flex gap-2"><Button variant="primary" disabled={busy}>Save reply</Button><Button type="button" onClick={() => setF(null)}>Close</Button></div></Form> : <Button className="mt-3" onClick={() => setF(empty)}>Add a quick reply</Button>)}<ErrorText error={error} /></section>;
}
