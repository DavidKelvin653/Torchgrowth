"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Form, ErrorText } from "@/components/client";
import { CURRENCIES, toMinor } from "@/lib/minor";
import { useOrders } from "../orders/ui";

const L = "label !mb-0", whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : null), money = (s: string) => (s.trim() ? toMinor(s) : null), badMoney = (s: string) => Boolean(s.trim()) && toMinor(s) === null;
const row = () => ({ name: "", quantity: "", price: "", cost: "", lowAt: "" });
export function AddItem({ products, start }: { products: { id: string; name: string }[]; start: boolean }) {
  const { op, busy, error, setError } = useOrders("/api/stock"), [open, setOpen] = useState(start), [p, setP] = useState({ id: "", name: "", price: "", currency: "NGN" }), [rows, setRows] = useState([row()]);
  const set = (n: number, x: Partial<ReturnType<typeof row>>) => setRows(rows.map((r, k) => (k === n ? { ...r, ...x } : r)));
  const [grid, setGrid] = useState({ sizes: "", colours: "" }), split = (t: string) => [...new Set(t.split(",").map((x) => x.trim()).filter(Boolean))];
  const make = () => {
    const sizes = split(grid.sizes), colours = split(grid.colours), names = colours.length && sizes.length ? colours.flatMap((c) => sizes.map((z) => `${c}, ${z}`)) : [...colours, ...sizes];
    if (!names.length) return setError("Write the sizes or colours first, with a comma between them");
    if (names.length > 60) return setError("That makes more than 60 options. Add them in two parts.");
    setError(null); setRows(names.map((name) => ({ ...row(), name: name.slice(0, 80) }))); setGrid({ sizes: "", colours: "" });
  };
  if (!open) return <Button onClick={() => setOpen(true)}>Add an item</Button>;
  const save = async () => {
    if (!p.id && (!p.name.trim() || !money(p.price))) return setError("Give the product a name and a price such as 12,500");
    if (rows.some((r) => whole(r.quantity) === null || (r.lowAt.trim() && whole(r.lowAt) === null) || badMoney(r.price) || badMoney(r.cost))) return setError("Enter how many you have as a whole number, and check the amounts");
    const r = await op("track", { product: { productId: p.id || null, ...(p.id ? {} : { name: p.name.trim(), price: money(p.price), currency: p.currency }), options: rows.map((x) => ({ name: x.name.trim(), quantity: whole(x.quantity), price: money(x.price), cost: money(x.cost), lowAt: x.lowAt.trim() ? whole(x.lowAt) : null })) } });
    if (r) { setP({ id: "", name: "", price: "", currency: p.currency }); setRows([row()]); setOpen(false); }
  };
  return <Form className="grid max-w-3xl gap-5" onSubmit={(e) => { e.preventDefault(); void save(); }}><h2 className="text-lg font-semibold">Add an item</h2>
    <label className={L}>Product<select className="input mt-1.5" value={p.id} onChange={(e) => setP({ ...p, id: e.target.value })}><option value="">New product</option>{products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    {!p.id && <div className="grid gap-3 sm:grid-cols-[1fr_9rem_7rem]"><label className={L}>Name<input maxLength={160} className="input mt-1.5" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label><label className={L}>Price<input inputMode="decimal" className="input mt-1.5" value={p.price} onChange={(e) => setP({ ...p, price: e.target.value })} /></label><label className={L}>Currency<select className="input mt-1.5" value={p.currency} onChange={(e) => setP({ ...p, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label></div>}
    <details className="rounded-[10px] border border-line p-3"><summary className="cursor-pointer">Many sizes or colours</summary><div className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"><label className={L}>Colours<input placeholder="Red, Black" className="input mt-1.5" value={grid.colours} onChange={(e) => setGrid({ ...grid, colours: e.target.value })} /></label><label className={L}>Sizes<input placeholder="S, M, L" className="input mt-1.5" value={grid.sizes} onChange={(e) => setGrid({ ...grid, sizes: e.target.value })} /></label><Button type="button" onClick={make}>Make the list</Button></div><p className="mt-2 text-sm text-muted">One line for every colour in every size. This replaces the lines below.</p></details>
    <ul className="grid gap-4">{rows.map((r, n) => <li key={n} className="grid grid-cols-2 gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_6rem_8rem_8rem_6rem]"><label className={`${L} col-span-2 sm:col-span-1`}>Size, colour or other option<input maxLength={80} placeholder={rows.length > 1 ? "Red, size M" : "Leave empty if there is only one"} className="input mt-1.5" value={r.name} onChange={(e) => set(n, { name: e.target.value })} /></label>
      <label className={L}>You have<input inputMode="numeric" className="input mt-1.5" value={r.quantity} onChange={(e) => set(n, { quantity: e.target.value })} /></label><label className={L}>Own price<input inputMode="decimal" placeholder="Same" className="input mt-1.5" value={r.price} onChange={(e) => set(n, { price: e.target.value })} /></label><label className={L}>Cost to you<input inputMode="decimal" className="input mt-1.5" value={r.cost} onChange={(e) => set(n, { cost: e.target.value })} /></label><label className={L}>Low at<input inputMode="numeric" className="input mt-1.5" value={r.lowAt} onChange={(e) => set(n, { lowAt: e.target.value })} /></label></li>)}</ul>
    <div className="flex flex-wrap gap-2"><Button type="button" onClick={() => setRows([...rows, row()])}>Add another option</Button><Button variant="primary" disabled={busy}>Save item</Button>{!start && <Button type="button" onClick={() => setOpen(false)}>Close</Button>}</div><ErrorText error={error} /></Form>;
}

export function Count({ items }: { items: { id: string; label: string; onHand: number }[] }) {
  const { op, busy, error, setError } = useOrders("/api/stock"), [n, setN] = useState<Record<string, string>>({}), [note, setNote] = useState("");
  const filled = items.filter((i) => n[i.id]?.trim());
  const save = async () => {
    if (filled.some((i) => whole(n[i.id]!) === null)) return setError("Use whole numbers");
    const r = await op("count", { rows: filled.map((i) => ({ id: i.id, counted: whole(n[i.id]!), seen: i.onHand })) }) as { matched: number; changed: number; again: string[] } | undefined;
    if (r) { setN({}); setNote(`${r.matched} matched, ${r.changed} corrected.${r.again.length ? ` Count again, because it was sold or changed while you counted: ${r.again.join("; ")}.` : ""}`); }
  };
  return <Form className="mt-6 max-w-xl" onSubmit={(e) => { e.preventDefault(); void save(); }}><p className="text-sm text-muted">Count everything in the shop, including items set aside for customers. Leave out what you did not count.</p>
    <ul className="mt-3 divide-y divide-line">{items.map((i) => <li key={i.id}><label className="grid min-h-14 grid-cols-[1fr_6rem] items-center gap-4 py-2"><span className="min-w-0 break-words">{i.label}<span className="block text-sm text-muted">{i.onHand} recorded</span></span><input inputMode="numeric" className="input text-right" value={n[i.id] ?? ""} onChange={(e) => setN({ ...n, [i.id]: e.target.value })} /></label></li>)}</ul>
    <div className="sticky bottom-0 mt-4 bg-bg py-3"><Button variant="primary" disabled={busy || !filled.length}>Save {filled.length || ""} count{filled.length === 1 ? "" : "s"}</Button></div>{note && <p role="status" className="mt-2">{note}</p>}<ErrorText error={error} /></Form>;
}

export function ItemActions({ v, manage, edits }: { v: { id: string; name: string; price: string; cost: string; lowAt: string }; manage: boolean; edits: boolean }) {
  const { op, busy, error, setError } = useOrders("/api/stock"), router = useRouter(), [c, setC] = useState({ kind: "received", quantity: "", reason: "" }), [f, setF] = useState(v);
  if (!edits) return null;
  return <aside className="grid content-start gap-8">
    <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const n = whole(c.quantity); if (!n) return setError("Enter how many"); void op("change", { id: v.id, change: { kind: c.kind, quantity: n, reason: c.reason.trim() || null } }).then((r) => { if (r) setC({ ...c, quantity: "", reason: "" }); }); }}><h2 className="font-semibold">Change the quantity</h2>
      <label className={L}>What happened<select className="input mt-1.5" value={c.kind} onChange={(e) => setC({ ...c, kind: e.target.value })}><option value="received">New stock came in</option><option value="removed">Damaged, lost or used</option></select></label><label className={L}>How many<input inputMode="numeric" className="input mt-1.5" value={c.quantity} onChange={(e) => setC({ ...c, quantity: e.target.value })} /></label><label className={L}>Reason<input maxLength={200} required={c.kind === "removed"} className="input mt-1.5" value={c.reason} onChange={(e) => setC({ ...c, reason: e.target.value })} /></label><Button variant="primary" disabled={busy}>Save change</Button></Form>
    {manage && <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (badMoney(f.price) || badMoney(f.cost) || (f.lowAt.trim() && whole(f.lowAt) === null)) return setError("Check the amounts"); void op("edit", { id: v.id, variant: { name: f.name.trim(), price: money(f.price), cost: money(f.cost), lowAt: f.lowAt.trim() ? whole(f.lowAt) : null } }); }}><h2 className="font-semibold">Details</h2>
      {([["name", "Option"], ["price", "Own price"], ["cost", "Cost to you"], ["lowAt", "Tell me when it is down to"]] as const).map(([k, l]) => <label key={k} className={L}>{l}<input inputMode={k === "name" ? "text" : "decimal"} className="input mt-1.5" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}<Button disabled={busy}>Save details</Button>
      <Button type="button" disabled={busy} onClick={() => { if (confirm("Stop selling this item? Its history stays.")) void op("archive", { id: v.id }, false).then((r) => { if (r) router.push("/stock"); }); }}>Stop selling this</Button></Form>}<ErrorText error={error} /></aside>;
}
