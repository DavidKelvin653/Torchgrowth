"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { CURRENCIES, plain, show, toMinor, type Currency } from "@/lib/minor";
import { exampleList, readList, type Column, type ListRow, type Use } from "@/sales/list";
import type { Field, Settings } from "@/sales/presets";
import { Source } from "../import/ui";
import { useOrders } from "../orders/ui";
import { Details } from "./forms";

/** `ask`: shown for checking. It stays where it is while someone corrects it. */
type Row = Omit<ListRow, "price"> & { id: number; price: string; ask: boolean };
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one.toLowerCase() : more.toLowerCase()}`, NEW = "+new", BATCH = 300;
const STATUS = { available: "Available", reserved: "Reserved", sold: "Sold" } as const;

/** Opens on its own only at the start, and never closes by itself: the result of a save would disappear with it. */
export function Fold({ title, open: first, id, children }: { title: string; open: boolean; id?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(first);
  return <details id={id} className="mb-4 scroll-mt-24" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary className="cursor-pointer py-2 font-semibold">{title}</summary><div className="pt-2">{children}</div></details>;
}

/** Paste or choose a file, say once what an unknown column is, check what Torch is not sure of, save. */
export function ListImport({ industry, settings, currency }: { industry: string; settings: Settings; currency: string }) {
  const { op, busy, error, setError } = useOrders("/api/sales"), [s, setS] = useState(settings), [text, setText] = useState(""), [cols, setCols] = useState<{ l: Column[]; use: Use } | null>(null), [rows, setRows] = useState<Row[] | null>(null), [cur, setCur] = useState(currency), [done, setDone] = useState<string[] | null>(null);
  const reset = () => { setRows(null); setCols(null); setText(""); setError(null); };
  const check = (l: ListRow[]) => { const c = l.find((r) => r.currency)?.currency ?? currency; setCols(null); setCur(c); setRows(l.map((r, id) => ({ ...r, id, price: r.price === null ? "" : plain(r.price).replace(/\.00$/, ""), ask: r.notes.length > 0 || Boolean(r.currency && r.currency !== c) }))); };
  const read = (t: string) => { const r = readList(t, s); setDone(null); if (!r.rows.length) return setError(`Nothing found. Write one ${s.item.toLowerCase()} on each line with its price, or choose a file with column names in the first row.`); setError(null); setText(t); if (r.unknown.length) setCols({ l: r.unknown, use: {} }); else check(r.rows); };
  const match = async () => {
    const use: Use = {}, fields: Field[] = [...s.fields]; let n = fields.length;
    for (const c of cols!.l) {
      const to = cols!.use[c.at] ?? ""; if (to !== NEW) { use[c.at] = to; continue; }
      do n++; while (fields.some((f) => f.key === `own_${n}`));
      const word = c.head.toLowerCase().replace(/s$/, "").slice(0, 30); fields.push({ key: `own_${n}`, label: c.head, type: c.numbers ? "number" : "text", words: c.numbers && word ? [word] : [], options: [], rule: "same", place: false, ask: null }); use[c.at] = `own_${n}`;
    }
    const next = { ...s, fields };
    // The new detail is saved first, because the items need it.
    if (fields.length > s.fields.length) { if (!(await op("settings", { industry, settings: next }, false))) return; setS(next); }
    check(readList(text, next, use).rows);
  };
  if (cols) { const free = 12 - s.fields.length - Object.values(cols.use).filter((x) => x === NEW).length, names = new Set(s.fields.map((f) => f.label.toLowerCase())); return <Form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void match(); }}>
    <p>Torch does not know {cols.l.length === 1 ? "this column" : "these columns"}. Leave out what customers never ask for.</p>
    {cols.l.map((c) => <div key={c.at}><label className="label" htmlFor={`c-${c.at}`}>{c.head}</label><select id={`c-${c.at}`} className="input" value={cols.use[c.at] ?? ""} onChange={(e) => setCols({ ...cols, use: { ...cols.use, [c.at]: e.target.value } })}><option value="">Leave out</option>{(free > 0 || cols.use[c.at] === NEW) && !names.has(c.head.toLowerCase()) && <option value={NEW}>Save as a new detail</option>}{s.fields.map((f) => <option key={f.key} value={f.key}>This is: {f.label}</option>)}</select><p className="mt-1 break-words text-sm text-muted">For example: {c.sample}</p></div>)}
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy}>Continue</Button><Button type="button" onClick={reset}>Start again</Button></div><ErrorText error={error} /></Form>; }
  if (!rows) return <div className="grid gap-4">{done && <div role="status" className="border-l-2 border-ember pl-3 text-sm">{done.map((d) => <p key={d} className="break-words">{d}</p>)}</div>}
    <Source label="Paste your list, or choose an Excel or CSV file" hint={["Name", "Price", ...s.fields.map((f) => f.label)].join(", ")} accept=".csv,.txt,.tsv,.xlsx" onText={read} setError={setError} />
    <p className="text-sm text-muted">Nothing is saved before you check it. No list yet? <a className="underline" download="my-list.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${exampleList(s)}`)}`}>Get an empty one to fill in</a>.</p><ErrorText error={error} /></div>;

  const set = (id: number, x: Partial<Row>) => setRows((l) => l!.map((r) => (r.id === id ? { ...r, ...x } : r))), drop = (id: number) => { const l = rows.filter((r) => r.id !== id); if (l.length) setRows(l); else reset(); };
  const good = (r: Row) => Boolean(r.name.trim()) && (toMinor(r.price) ?? 0) > 0 && (!r.currency || r.currency === cur), ready = rows.filter(good), left = rows.length - ready.length, asks = rows.filter((r) => r.ask), fine = rows.filter((r) => !r.ask);
  const details = (d: Record<string, string>) => s.fields.filter((f) => d[f.key]).map((f) => `${f.label}: ${d[f.key]}`).join(", ");
  const save = async () => {
    const batch = ready.slice(0, BATCH), r = await op("items.import", { list: { currency: cur, items: batch.map((x) => ({ name: x.name.trim(), option: x.option, price: toMinor(x.price)!, quantity: x.quantity, availability: x.availability, details: x.details })) } }); if (!r) return;
    const rest = rows.filter((x) => !batch.includes(x)), more = r.more as number; setDone([!r.added && !r.updated && !(r.notes as string[]).length ? "All of these are in Torch already. Nothing changed." : `${many(r.added as number, s.item, s.items)} added${r.updated ? `, ${r.updated} updated` : ""}.`, ...(r.notes as string[]), ...(more ? [`${more} more like this.`] : [])]);
    if (rest.length) setRows(rest); else reset();
  };
  const One = (r: Row) => <li key={r.id} className="grid gap-2 border-b border-line py-3">
    <div className="grid grid-cols-[1fr_8rem] gap-2"><input aria-label={`Name ${r.id + 1}`} maxLength={160} className="input" value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} /><input aria-label={`Price ${r.id + 1}`} inputMode="decimal" placeholder="Price" className="input" value={r.price} onChange={(e) => set(r.id, { price: e.target.value, currency: null })} /></div>
    <p className="break-words text-sm text-muted">{[r.option, r.quantity !== null ? `${r.quantity} in stock` : "", details(r.details), r.availability && r.availability !== "available" ? STATUS[r.availability] : ""].filter(Boolean).join(", ") || "No details"}</p>
    {r.ask && <p className="break-words text-sm text-warn">{[...r.notes, ...(r.currency && r.currency !== cur ? [`This price is in ${r.currency}. Write it in ${cur}`] : [])].join(". ")}. In your list: {r.line}</p>}
    <details><summary className="cursor-pointer py-1 text-sm">Change details</summary><div className="grid gap-3 pt-2 sm:grid-cols-2"><Details fields={s.fields} v={r.details} set={(d) => set(r.id, { details: d })} id={`l${r.id}`} /><div><label className="label" htmlFor={`l${r.id}-s`}>Still available?</label><select id={`l${r.id}-s`} className="input" value={r.availability ?? "available"} onChange={(e) => set(r.id, { availability: e.target.value as Row["availability"] })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div></div></details>
    <Button type="button" size="sm" variant="ghost" className="justify-self-start" aria-label={`Leave out ${r.name || `row ${r.id + 1}`}`} onClick={() => drop(r.id)}>Leave out</Button></li>;
  return <div className="grid gap-5">{done && <div role="status" className="border-l-2 border-ember pl-3 text-sm">{done.map((d) => <p key={d} className="break-words">{d}</p>)}</div>}
    {asks.length > 0 && <section><h3 className="font-semibold">Check {asks.length === 1 ? "this one" : `these ${asks.length}`}</h3><ul>{asks.slice(0, 50).map(One)}</ul>{asks.length > 50 && <p className="py-2 text-sm text-muted">{asks.length - 50} more after you save or leave out some of these.</p>}</section>}
    {fine.length > 0 && <section><h3 className="font-semibold">Torch read {many(fine.length, s.item, s.items)} without a question</h3><p className="mt-1 break-words text-sm text-muted">The first one: {[fine[0]!.name, fine[0]!.price && toMinor(fine[0]!.price) ? show(toMinor(fine[0]!.price)!, cur as Currency) : "", details(fine[0]!.details)].filter(Boolean).join(", ")}</p><details className="mt-1"><summary className="cursor-pointer py-2 text-sm">See and change them</summary><ul>{fine.slice(0, 100).map(One)}</ul>{fine.length > 100 && <p className="py-2 text-sm text-muted">The first 100 are shown.</p>}</details></section>}
    <div><label className="label" htmlFor="l-cur">All prices are in</label><select id="l-cur" className="input !w-auto" value={cur} onChange={(e) => setCur(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></div>
    {left > 0 && <p className="text-sm text-warn">{left} without a usable price will not be saved yet.</p>}
    <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy || !ready.length} onClick={() => void save()}>Save {many(Math.min(ready.length, BATCH), s.item, s.items)}</Button><Button disabled={busy} onClick={reset}>Start again</Button></div><ErrorText error={error} /></div>;
}
