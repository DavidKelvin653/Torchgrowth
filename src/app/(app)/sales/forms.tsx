"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button } from "@/components/ui";
import { ErrorText, Form, useApi } from "@/components/client";
import { CURRENCIES, toMinor } from "@/lib/minor";
import { preset, PRESETS, type Field, type Settings } from "@/sales/presets";
import { useOrders } from "../orders/ui";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], L = "label";
type Dept = { id: string; name: string; icon: string };

function SettingsFields({ s, set }: { s: Settings; set: (s: Settings) => void }) {
  const up = (x: Partial<Settings>) => set({ ...s, ...x }), field = (n: number, x: Partial<Field>) => up({ fields: s.fields.map((f, k) => (k === n ? { ...f, ...x } : f)) });
  const from = s.hours[0]?.from ?? "09:00", to = s.hours[0]?.to ?? "17:00", mixed = s.hours.some((h) => h.from !== from || h.to !== to);
  const add = () => { let n = s.fields.length + 1; while (s.fields.some((f) => f.key === `own_${n}`)) n++; up({ fields: [...s.fields, { key: `own_${n}`, label: "", type: "text", words: [], options: [], rule: "same", place: false, ask: null }] }); };
  return <div className="grid gap-5">
    <div className="grid grid-cols-2 gap-3"><div><label className={L} htmlFor="s-item">You sell a…</label><input id="s-item" className="input" maxLength={30} required value={s.item} onChange={(e) => up({ item: e.target.value })} /></div><div><label className={L} htmlFor="s-items">More than one</label><input id="s-items" className="input" maxLength={30} required value={s.items} onChange={(e) => up({ items: e.target.value })} /></div></div>
    <fieldset className="grid gap-3"><legend className="mb-2 font-semibold">Details you save for each item</legend>
      {s.fields.map((f, n) => <div key={f.key} className="grid gap-2 border-b border-line pb-3 sm:grid-cols-[1fr_150px]">
        <input aria-label={`Name of detail ${n + 1}`} placeholder="For example: Colour" className="input" required maxLength={40} value={f.label} onChange={(e) => field(n, { label: e.target.value })} />
        <select aria-label={`Kind of detail ${n + 1}`} className="input" value={f.type} onChange={(e) => field(n, { type: e.target.value as Field["type"] })}><option value="text">Words</option><option value="number">Number</option><option value="year">Year</option><option value="choice">Fixed choices</option></select>
        {f.type === "choice" && <input aria-label={`Choices for ${f.label || "this detail"}, with commas`} placeholder="Choices, with commas" className="input sm:col-span-2" defaultValue={f.options.map((o) => o.v).join(", ")} onBlur={(e) => field(n, { options: [...new Set(e.target.value.split(",").map((v) => v.trim()).filter(Boolean))].map((v) => f.options.find((o) => o.v === v) ?? { v, words: [] }) })} />}
        {f.type === "number" && <input aria-label={`Word customers write after the number for ${f.label || "this detail"}`} placeholder="Word after the number, such as bedroom" className="input sm:col-span-2" defaultValue={f.words.join(", ")} onBlur={(e) => field(n, { words: e.target.value.toLowerCase().split(",").map((v) => v.trim()).filter(Boolean) })} />}
        <input aria-label={`Question about ${f.label || "this detail"}`} placeholder="Question when the customer did not say it (optional)" className="input sm:col-span-2" maxLength={160} value={f.ask ?? ""} onChange={(e) => field(n, { ask: e.target.value || null })} />
        <Button type="button" size="sm" variant="ghost" className="justify-self-start" onClick={() => up({ fields: s.fields.filter((_, k) => k !== n) })}>Remove {f.label || "this detail"}</Button></div>)}
      {s.fields.length < 12 && <Button type="button" className="justify-self-start" onClick={add}>Add a detail</Button>}</fieldset>
    <label className="flex items-center gap-3"><input type="checkbox" className="size-5" checked={s.bookings} onChange={(e) => up({ bookings: e.target.checked })} />Customers can book a time</label>
    {s.bookings && <div className="grid gap-3">
      <div><label className={L} htmlFor="s-booking">You call it a…</label><input id="s-booking" className="input" maxLength={30} required value={s.booking} onChange={(e) => up({ booking: e.target.value })} /></div>
      <fieldset><legend className={L}>Open on</legend><div className="flex flex-wrap gap-x-4 gap-y-2">{DAYS.map((d, i) => { const h = s.hours.find((x) => x.day === i + 1); return <label key={d} className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={Boolean(h)} onChange={(e) => up({ hours: e.target.checked ? [...s.hours, { day: i + 1, from, to }].sort((a, b) => a.day - b.day) : s.hours.filter((x) => x.day !== i + 1) })} />{d}</label>; })}</div></fieldset>
      {mixed ? <div className="grid gap-2">{s.hours.map((h) => <div key={h.day} className="grid grid-cols-[3rem_1fr_1fr] items-center gap-2"><span>{DAYS[h.day - 1]}</span>{(["from", "to"] as const).map((k) => <input key={k} type="time" aria-label={`${DAYS[h.day - 1]} ${k}`} className="input" value={h[k]} onChange={(e) => up({ hours: s.hours.map((x) => (x.day === h.day ? { ...x, [k]: e.target.value } : x)) })} />)}</div>)}</div>
        : <div className="grid grid-cols-2 gap-3">{(["from", "to"] as const).map((k) => <div key={k}><label className={L} htmlFor={`s-${k}`}>{k === "from" ? "From" : "Until"}</label><input id={`s-${k}`} type="time" className="input" required value={k === "from" ? from : to} onChange={(e) => up({ hours: s.hours.map((h) => ({ ...h, [k]: e.target.value })) })} /></div>)}</div>}
      <div className="grid grid-cols-2 gap-3"><div><label className={L} htmlFor="s-min">Minutes each</label><input id="s-min" type="number" min={10} max={480} className="input" value={s.minutes} onChange={(e) => up({ minutes: Number(e.target.value) })} /></div><div><label className={L} htmlFor="s-once">At the same time</label><input id="s-once" type="number" min={1} max={50} className="input" value={s.atOnce} onChange={(e) => up({ atOnce: Number(e.target.value) })} /></div></div>
      <div><label className={L} htmlFor="s-place">Where customers go (optional)</label><input id="s-place" className="input" maxLength={200} value={s.place} onChange={(e) => up({ place: e.target.value })} /></div>
      <div><label className={L} htmlFor="s-closed">Closed on these dates (optional)</label><input id="s-closed" className="input" placeholder="2027-01-01, 2027-04-05" defaultValue={s.closedOn.join(", ")} onBlur={(e) => up({ closedOn: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) })} /></div></div>}
    <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={s.orders} onChange={(e) => up({ orders: e.target.checked })} /><span>Customers order in the chat<span className="block text-sm text-muted">Torch prepares an order when someone names an item. Leave it off if people come to see it first.</span></span></label>
  </div>;
}

export function StartSales({ departments, ai, limit }: { departments: Dept[]; ai: boolean; limit: string }) {
  const { op, busy, error } = useOrders("/api/sales"), router = useRouter(), [text, setText] = useState(""), [p, setP] = useState<{ industry: string; settings: Settings; known: boolean } | null>(null), [agent, setAgent] = useState(true), [depts, setDepts] = useState<string[]>([]), [missed, setMissed] = useState<string[] | null>(null);
  const pick = (id: string, known = true) => { const x = preset(id)!; setP({ industry: id, settings: x.settings, known }); setDepts(ai ? x.departments.filter((d) => departments.some((o) => o.id === d)) : []); };
  if (missed) return <div className="max-w-2xl" role="status"><p className="font-semibold">Your sales page is ready. Some extras could not be added:</p><ul className="my-3 list-disc pl-5">{missed.map((m) => <li key={m}>{m}</li>)}</ul><Button variant="primary" onClick={() => { router.refresh(); }}>Continue</Button></div>;
  if (!p) return <Form className="max-w-2xl" onSubmit={(e) => { e.preventDefault(); void op("plan", { text }, false).then((r) => r && pick(r.industry as string, r.known as boolean)); }}>
    <label className="block text-lg font-semibold" htmlFor="biz">What does your business do?</label><input id="biz" className="input my-3" maxLength={300} required placeholder="I run a car dealership in Abuja" value={text} onChange={(e) => setText(e.target.value)} />
    <Button variant="primary" disabled={busy}>Prepare my sales</Button><ErrorText error={error} /></Form>;
  const x = preset(p.industry)!, s = p.settings, open = s.hours.map((h) => DAYS[h.day - 1]).join(", ");
  return <Form className="grid max-w-2xl gap-6" onSubmit={(e) => { e.preventDefault(); void op("start", { start: { industry: p.industry, settings: s, agent: agent && Boolean(x.pack), departments: depts } }, false).then((r) => { if (!r) return; const m = r.missed as string[]; if (m.length) setMissed(m); else router.refresh(); }); }}>
    {!p.known && <p className="text-warn" role="status">Torch does not know this kind of business yet. Choose the nearest one, or add your own details below.</p>}
    <div><label className={L} htmlFor="industry">Your kind of business</label><select id="industry" className="input" value={p.industry} onChange={(e) => pick(e.target.value)}>{PRESETS.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></div>
    <dl className="grid gap-3"><div><dt className="text-sm text-muted">Saved for each {s.item.toLowerCase()}</dt><dd>{s.fields.map((f) => f.label).filter(Boolean).join(", ") || "Name and price"}</dd></div>
      {s.bookings && <div><dt className="text-sm text-muted">{s.booking}</dt><dd>{open}, {s.hours[0]?.from} to {s.hours[0]?.to}, {s.minutes} minutes each</dd></div>}</dl>
    {x.care && <p className="border-l-2 border-warn pl-3 text-sm">{x.care}</p>}
    <details key={p.industry}><summary className="cursor-pointer py-2 font-semibold">Change these details or times</summary><div className="pt-3"><SettingsFields s={s} set={(n) => setP({ ...p, settings: n })} /></div></details>
    {x.pack && <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={agent} onChange={(e) => setAgent(e.target.checked)} /><span>Add an agent for this business<span className="block text-sm text-muted">It starts as a draft. You test it and switch it on.</span></span></label>}
    {departments.length > 0 && <fieldset><legend className="font-semibold">Start these departments</legend><p className="mb-2 text-sm text-muted">{ai ? `Each works once a day on its own and may use up to ${limit} AI tokens a month. Your approval rules stay as they are.` : "They need an AI model. Add one in AI Engine first, then start them on the Departments page."}</p>
      {ai && <div className="grid gap-1 sm:grid-cols-2">{departments.map((d) => <label key={d.id} className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" checked={depts.includes(d.id)} onChange={(e) => setDepts(e.target.checked ? [...depts, d.id] : depts.filter((o) => o !== d.id))} />{d.icon} {d.name}</label>)}</div>}</fieldset>}
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy}>Use this</Button><Button type="button" variant="ghost" onClick={() => setP(null)}>Back</Button></div><ErrorText error={error} /></Form>;
}
export function SettingsForm({ industry, settings }: { industry: string; settings: Settings }) {
  const { op, busy, error } = useOrders("/api/sales"), [s, setS] = useState(settings), [saved, setSaved] = useState(false);
  return <Form className="grid max-w-2xl gap-5" onSubmit={(e) => { e.preventDefault(); setSaved(false); void op("settings", { industry, settings: s }).then((r) => setSaved(Boolean(r))); }}><SettingsFields s={s} set={setS} /><div className="flex items-center gap-3"><Button variant="primary" disabled={busy}>Save</Button>{saved && <span role="status">Saved.</span>}</div><ErrorText error={error} /></Form>;
}

export function Details({ fields, v, set, id }: { fields: Field[]; v: Record<string, string>; set: (v: Record<string, string>) => void; id: string }) {
  return fields.map((f) => <div key={f.key}><label className={L} htmlFor={`${id}-${f.key}`}>{f.label}</label>{f.type === "choice" ? <select id={`${id}-${f.key}`} className="input" value={v[f.key] ?? ""} onChange={(e) => set({ ...v, [f.key]: e.target.value })}><option value="">Not known</option>{f.options.map((o) => <option key={o.v}>{o.v}</option>)}</select>
    : <input id={`${id}-${f.key}`} className="input" maxLength={200} inputMode={f.type === "text" ? "text" : "numeric"} value={v[f.key] ?? ""} onChange={(e) => set({ ...v, [f.key]: e.target.value })} />}</div>);
}
/** Made smaller on the phone first, so an upload costs little data. */
async function small(f: File): Promise<Blob> {
  try {
    const b = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height);
    return (await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85))) ?? f;
  } catch { return f; }
}
function usePhotos() {
  const api = useApi();
  return async (id: string, files: File[]) => { for (const f of files) { const form = new FormData(); form.set("file", await small(f), f.name.replace(/\.\w+$/, "") + ".jpg"); form.set("rightsConfirmed", "true"); const { asset } = await api<{ asset: { id: string } }>("/api/assets", { form }); await api("/api/sales", { body: { op: "photo.add", id, assetId: asset.id } }); } };
}
const TYPES = "image/png,image/jpeg,image/webp", MINE = "Add only photos that you may use.";
function Photos({ id, name, photos }: { id: string; name: string; photos: string[] }) {
  const { op, run, busy, error } = useOrders("/api/sales"), send = usePhotos();
  return <div className="mt-3">{photos.length > 0 && <ul className="mb-3 flex flex-wrap gap-3">{photos.map((a, n) => <li key={a} className="grid w-28 gap-1"><img src={`/api/assets/${a}/file`} alt={`Photo ${n + 1} of ${name}`} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
      {n === 0 ? <span className="flex min-h-9 items-center text-sm text-muted">Sent with offers</span> : <Button size="sm" disabled={busy} aria-label={`Use photo ${n + 1} first`} onClick={() => void op("photo.first", { id, assetId: a })}>Use first</Button>}<Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove photo ${n + 1}`} onClick={() => { if (confirm("Remove this photo from the item?")) void op("photo.remove", { id, assetId: a }); }}>Remove</Button></li>)}</ul>}
    {photos.length < 10 && <><label className="label" htmlFor={`${id}-photos`}>{busy ? "Working…" : "Add photos"}</label><input id={`${id}-photos`} type="file" multiple accept={TYPES} className="input" disabled={busy} onChange={(e) => { const el = e.target, files = [...(el.files ?? [])].slice(0, 10 - photos.length); if (files.length) void run(() => send(id, files)).then(() => { el.value = ""; }); }} /><p className="mt-1 text-sm text-muted">{MINE} The first one goes with offers, up to five when a customer asks for photos.</p></>}<ErrorText error={error} /></div>;
}
export function AddItem({ fields, item, currency }: { fields: Field[]; item: string; currency: string }) {
  const { op, run, busy, error, setError } = useOrders("/api/sales"), send = usePhotos(), [files, setFiles] = useState<File[]>([]), [k, setK] = useState(0), [name, setName] = useState(""), [price, setPrice] = useState(""), [cur, setCur] = useState(currency), [d, setD] = useState<Record<string, string>>({});
  return <Form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const p = price.trim() ? toMinor(price) : 0; if (p === null) return setError("Write the price as a number, such as 4,500,000"); void op("item.add", { item: { name, price: p || null, currency: cur, details: d } }, !files.length).then((r) => { if (!r) return; setName(""); setPrice(""); setD({}); setFiles([]); setK(k + 1); if (files.length) void run(() => send(String(r.id), files)); }); }}>
    <div className="sm:col-span-2"><label className={L} htmlFor="i-name">Name</label><input id="i-name" className="input" required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} /></div>
    <div><label className={L} htmlFor="i-price">Price</label><input id="i-price" className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div><div><label className={L} htmlFor="i-cur">Currency</label><select id="i-cur" className="input" value={cur} onChange={(e) => setCur(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></div>
    <Details fields={fields} v={d} set={setD} id="new" /><div className="sm:col-span-2"><label className={L} htmlFor="i-photos">Photos (optional)</label><input key={k} id="i-photos" type="file" multiple accept={TYPES} className="input" onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 10))} /><p className="mt-1 text-sm text-muted">{MINE}</p></div><div className="sm:col-span-2"><Button variant="primary" disabled={busy}>Add {item.toLowerCase()}</Button><ErrorText error={error} /></div></Form>;
}
export function ItemRow({ id, name, photos, line, details, fields, availability, edit }: { id: string; name: string; photos: string[]; line: string; details: Record<string, string | number>; fields: Field[]; availability: "available" | "reserved" | "sold"; edit: boolean }) {
  const { op, busy, error } = useOrders("/api/sales"), [open, setOpen] = useState(false), [d, setD] = useState<Record<string, string>>(Object.fromEntries(fields.filter((f) => details[f.key] !== undefined).map((f) => [f.key, String(details[f.key])])));
  return <li className="py-4"><div className="flex gap-3">{photos[0] && <img src={`/api/assets/${photos[0]}/file`} alt="" loading="lazy" className="size-16 shrink-0 rounded-lg object-cover" />}<div className="min-w-0"><p className="break-words font-medium">{name}{availability !== "available" && <Badge className="ml-2">{availability === "sold" ? "Sold" : "Reserved"}</Badge>}</p>{line && <p className="break-words text-sm text-muted">{line}</p>}</div></div>
    {edit && <div className="mt-2 flex flex-wrap items-center gap-2"><select aria-label={`Is ${name} still available?`} className="input !w-auto" disabled={busy} value={availability} onChange={(e) => void op("item.save", { id, item: { availability: e.target.value } })}><option value="available">Available</option><option value="reserved">Reserved</option><option value="sold">Sold</option></select><Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close" : "Details and photos"}</Button></div>}
    {open && <Photos id={id} name={name} photos={photos} />}
    {open && <Form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void op("item.save", { id, item: { details: d } }).then((r) => { if (r) setOpen(false); }); }}><Details fields={fields} v={d} set={setD} id={id} /><div className="sm:col-span-2"><Button variant="primary" disabled={busy}>Save</Button></div></Form>}<ErrorText error={error} /></li>;
}

export function Tap({ op: name, body, children, ask }: { op: string; body: object; children: React.ReactNode; ask?: string }) {
  const { op, busy, error } = useOrders("/api/sales");
  return <span><Button size="sm" disabled={busy} onClick={() => { if (!ask || confirm(ask)) void op(name, body); }}>{children}</Button><ErrorText error={error} /></span>;
}
export function BookForm({ times, contacts, items, word, move, contactId }: { times: { at: string; label: string }[]; contacts: { id: string; label: string }[]; items: { id: string; label: string }[]; word: string; move?: string; contactId?: string }) {
  const { op, busy, error } = useOrders("/api/sales"), [who, setWho] = useState(contactId ?? ""), [what, setWhat] = useState(""), [at, setAt] = useState("");
  if (!times.length) return <p className="text-sm text-muted">There is no free time in the next three weeks.</p>;
  return <Form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void op("book", { booking: { contactId: who, productId: what || null, startsAt: at, move: move ?? null } }).then((r) => { if (r) { setAt(""); setWhat(""); if (!move) setWho(""); } }); }}>
    {!move && <><div><label className={L} htmlFor="b-who">Customer</label><select id="b-who" required className="input" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
      <div><label className={L} htmlFor="b-what">For (optional)</label><select id="b-what" className="input" value={what} onChange={(e) => setWhat(e.target.value)}><option value="">Not one item</option>{items.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div></>}
    <div><label className={L} htmlFor={`b-at${move ?? ""}`}>Time</label><select id={`b-at${move ?? ""}`} required className="input" value={at} onChange={(e) => setAt(e.target.value)}><option value="">Choose</option>{times.map((t) => <option key={t.at} value={t.at}>{t.label}</option>)}</select></div>
    <div className="self-end"><Button variant="primary" disabled={busy}>{move ? "Move it" : `Book ${word.toLowerCase()}`}</Button></div><ErrorText error={error} /></Form>;
}
