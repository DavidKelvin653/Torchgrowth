"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { Kept, useDraft } from "@/components/drafts";
import { CURRENCIES, plain, show, toMinor } from "@/lib/minor";

export type Pick = { id: string; label: string; price: number | null; currency: string | null; free: number };
type Line = { variantId: string; name: string; quantity: string; price: string };
export type Editing = { id: string; currency: string; items: Line[]; discount: string; delivery: string; deposit: string; address: string; note: string; readyBy: string; workNote: string };
const L = "label !mb-0", blank = (): Line => ({ variantId: "", name: "", quantity: "1", price: "" }), txt = (n: number) => plain(n).replace(/\.00$/, "");
export function useOrders(path = "/api/orders") {
  const api = useApi(), a = useAction();
  return { ...a, op: (op: string, body: object = {}, refresh = true) => a.run(() => api<Record<string, unknown>>(path, { body: { op, ...body } }), { refresh }) };
}

export function OrderForm({ picks, contacts, contactId, threadId, edit, percent = 0 }: { picks: Pick[]; contacts: { id: string; label: string }[]; contactId: string | null; threadId: string | null; edit?: Editing; percent?: number }) {
  const { op, busy, error, setError } = useOrders(), router = useRouter();
  const draft = useDraft(edit ? null : `order:${threadId ?? contactId ?? "new"}`, { who: contactId ?? "", lines: edit?.items ?? [blank()], f: { currency: edit?.currency ?? picks.find((p) => p.currency)?.currency ?? "NGN", discount: edit?.discount ?? "", delivery: edit?.delivery ?? "", deposit: edit ? edit.deposit : null as string | null, readyBy: edit?.readyBy ?? "", workNote: edit?.workNote ?? "", address: edit?.address ?? "", note: edit?.note ?? "", test: false } }), { who, lines, f } = draft.value;
  const setWho = (v: string) => draft.set({ ...draft.value, who: v }), setLines = (v: Line[]) => draft.set({ ...draft.value, lines: v }), setF = (v: typeof f) => draft.set({ ...draft.value, f: v });
  const set = (n: number, p: Partial<Line>) => setLines(lines.map((x, k) => (k === n ? { ...x, ...p } : x))), opt = (s: string) => (s.trim() ? toMinor(s) : 0);
  const total = lines.reduce((n, l) => n + (toMinor(l.price) ?? 0) * (Number(l.quantity) || 0), 0) - (opt(f.discount) ?? 0) + (opt(f.delivery) ?? 0);
  // The usual deposit follows the total until someone types another one.
  const deposit = f.deposit ?? (percent && total > 0 ? txt(Math.round((total * percent) / 100)) : "");
  const save = async () => {
    const amounts = [f.discount, f.delivery, deposit].map(opt);
    if (!edit && !who) return setError("Choose a customer");
    if (lines.some((l) => (!l.variantId && !l.name.trim()) || toMinor(l.price) === null || !/^\d+$/.test(l.quantity) || Number(l.quantity) < 1)) return setError("Give every item a name, a whole quantity and a price such as 12,500");
    if (amounts.some((a) => a === null)) return setError("Check the discount, delivery fee and deposit");
    const body = { items: lines.map((l) => ({ variantId: l.variantId || null, ...(l.variantId ? {} : { name: l.name.trim() }), quantity: Number(l.quantity), unitPrice: toMinor(l.price)! })), discount: amounts[0], delivery: amounts[1], deposit: amounts[2], address: f.address.trim() || null, note: f.note.trim() || null, readyBy: f.readyBy || null, workNote: f.workNote.trim() || null };
    const r = await op(edit ? "change" : "create", edit ? { id: edit.id, order: body } : { order: { ...body, contactId: who, threadId: who === contactId ? threadId : null, currency: f.currency, test: f.test } }, false);
    if (r) { draft.clear(); router.push(`/orders/${String(r.id)}`); router.refresh(); }
  };
  return <Form className="mt-6 grid max-w-3xl gap-8" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <Kept show={draft.kept} again={draft.reset} />
    {!edit && <label className={L}>Customer<select className="input mt-1.5" value={who} onChange={(e) => setWho(e.target.value)}><option value="" disabled>Choose</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}
    <section><h2 className="text-lg font-semibold">Items</h2><ul className="mt-2 grid gap-5">{lines.map((l, n) => { const p = picks.find((x) => x.id === l.variantId); return <li key={n} className="grid grid-cols-[5rem_1fr_auto] items-end gap-3 sm:grid-cols-[1fr_5rem_9rem_auto]">
      <div className="col-span-3 grid gap-2 sm:col-span-1"><label className={L}>Item {n + 1}<select className="input mt-1.5" value={l.variantId} onChange={(e) => { const x = picks.find((v) => v.id === e.target.value); set(n, { variantId: e.target.value, price: x?.price ? txt(x.price) : l.price }); }}><option value="">Something else</option>{picks.map((x) => <option key={x.id} value={x.id}>{x.label} ({x.free > 0 ? `${x.free} left` : "sold out"})</option>)}</select></label>
        {!l.variantId && <input aria-label={`Name of item ${n + 1}`} placeholder="What is it?" maxLength={160} className="input" value={l.name} onChange={(e) => set(n, { name: e.target.value })} />}{p && Number(l.quantity) > p.free && <p role="status" className="text-sm text-warn">{p.free > 0 ? `Only ${p.free} left` : "Sold out"}. The customer cannot confirm until there is enough.</p>}</div>
      <label className={L}>Quantity<input inputMode="numeric" className="input mt-1.5" value={l.quantity} onChange={(e) => set(n, { quantity: e.target.value })} /></label><label className={L}>Price each<input inputMode="decimal" className="input mt-1.5" value={l.price} onChange={(e) => set(n, { price: e.target.value })} /></label>
      <Button type="button" aria-label={`Remove item ${n + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== n))}>Remove</Button></li>; })}</ul><Button type="button" className="mt-4" onClick={() => setLines([...lines, blank()])}>Add item</Button></section>
    <label className={L}>Delivery address<textarea rows={2} maxLength={500} className="input mt-1.5" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
    <section className="grid gap-3 sm:grid-cols-[12rem_1fr]"><label className={L}>Promised for<input type="date" className="input mt-1.5" value={f.readyBy} onChange={(e) => setF({ ...f, readyBy: e.target.value })} /></label><label className={L}>Notes for your team<textarea rows={2} maxLength={1000} placeholder="Style, fabric, lining. The customer does not see this." className="input mt-1.5" value={f.workNote} onChange={(e) => setF({ ...f, workNote: e.target.value })} /></label></section>
    <section className="grid gap-3 sm:grid-cols-3"><label className={L}>Delivery fee<input inputMode="decimal" className="input mt-1.5" value={f.delivery} onChange={(e) => setF({ ...f, delivery: e.target.value })} /></label><label className={L}>Discount<input inputMode="decimal" className="input mt-1.5" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></label><label className={L}>Deposit to start{percent > 0 && f.deposit === null ? ` (${percent}%)` : ""}<input inputMode="decimal" className="input mt-1.5" value={deposit} onChange={(e) => setF({ ...f, deposit: e.target.value })} /></label>
      <label className={`${L} sm:col-span-3`}>Note to the customer<input maxLength={1000} className="input mt-1.5" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      {!edit && <><label className={L}>Currency<select className="input mt-1.5" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label><label className="flex min-h-11 items-center gap-2 self-end sm:col-span-2"><input type="checkbox" className="size-5" checked={f.test} onChange={(e) => setF({ ...f, test: e.target.checked })} />Practice order: no stock or sales change</label></>}</section>
    <div className="flex flex-wrap items-center gap-4 border-t border-line pt-4"><p className="mr-auto text-xl font-semibold tabular-nums">{show(Math.max(0, total), f.currency)}</p><Button variant="primary" disabled={busy}>Save order</Button></div><ErrorText error={error} />
  </Form>;
}

type O = { id: string; status: string; url: string | null; unsent: boolean; share: string; phone: string | null; invoiceId: string | null; owed: number; currency: string; steps: string[]; step: string | null; readyBy: string; workNote: string; out: boolean; depositMissing: number; news: { kind: string; text: string } | null };
export function OrderActions({ o, edits, manage }: { o: O; edits: boolean; manage: boolean }) {
  const [plan, setPlan] = useState({ readyBy: o.readyBy, workNote: o.workNote }), [courier, setCourier] = useState("");
  const { op, busy, error } = useOrders(), [note, setNote] = useState(""), isNew = o.status === "new", moving = ["confirmed", "paid", "ready"].includes(o.status);
  const said = (r?: Record<string, unknown> | null) => { if (r) setNote(r.sent ? `On its way by ${String(r.via)}.` : `Ready, but not sent by Torch. ${String(r.reason)}. Share it yourself below.`); };
  return <aside className="grid content-start gap-2">
    {isNew && manage && o.unsent && <><Button variant="primary" disabled={busy} onClick={() => void op("send", { id: o.id }).then(said)}>Send summary to confirm</Button><Button disabled={busy} onClick={() => void op("link", { id: o.id })}>Get a link to share</Button></>}
    {isNew && !manage && o.unsent && <p className="text-sm text-muted">A manager sends the summary.</p>}
    {isNew && o.url && <>{o.phone && <Button asChild><a target="_blank" rel="noreferrer" href={`https://wa.me/${o.phone.replace(/\D/g, "")}?text=${encodeURIComponent(o.share)}`}>Share on your WhatsApp</a></Button>}<Button asChild><a target="_blank" rel="noreferrer" href={o.url}>See what the customer sees</a></Button></>}
    {isNew && edits && <><Button disabled={busy} onClick={() => { if (confirm("Did the customer clearly say yes to these items and this total?")) void op("confirm", { id: o.id }); }}>Customer said yes</Button><Button asChild><Link href={`/orders/${o.id}?edit=1`}>Edit</Link></Button></>}
    {edits && ["confirmed", "paid"].includes(o.status) && o.steps.length > 0 && <label className={L}>Stage<select className="input mt-1.5" disabled={busy} value={o.step ?? ""} onChange={(e) => { const step = e.target.value || null; if (!step || o.step || o.depositMissing <= 0 || confirm(`The deposit is not complete: ${show(o.depositMissing, o.currency)} is missing. Start anyway?`)) void op("step", { id: o.id, step }); }}><option value="">Not started</option>{o.step && !o.steps.includes(o.step) && <option value={o.step} disabled>{o.step}</option>}{o.steps.map((s) => <option key={s}>{s}</option>)}</select></label>}
    {edits && ["confirmed", "paid"].includes(o.status) && <Button variant={o.status === "paid" ? "primary" : undefined} disabled={busy} onClick={() => void op("progress", { id: o.id, to: "ready" })}>Mark as ready</Button>}
    {edits && moving && <Button variant={o.status === "ready" ? "primary" : undefined} disabled={busy} onClick={() => { if (o.owed <= 0 || confirm(`${show(o.owed, o.currency)} is not paid yet. Hand it over anyway?`)) void op("progress", { id: o.id, to: "delivered" }); }}>Mark as delivered</Button>}
    {edits && o.status === "ready" && !o.out && <details className="rounded-[10px] border border-line p-3"><summary className="cursor-pointer">Send it with a rider</summary><div className="mt-3 grid gap-2"><label className={L}>Rider name and phone<input maxLength={160} className="input mt-1.5" value={courier} onChange={(e) => setCourier(e.target.value)} /></label><p className="text-sm text-muted">The customer sees this on their order page.</p><Button disabled={busy} onClick={() => { if (o.owed <= 0 || confirm(`${show(o.owed, o.currency)} is not paid yet. Send it out anyway?`)) void op("out", { id: o.id, courier: courier.trim() || null }); }}>It has left the shop</Button></div></details>}
    {o.news && <div className="grid gap-2 rounded-[10px] border border-line p-3"><p className="font-medium">Tell the customer</p><p className="break-words text-sm text-muted">{o.news.text}</p>{manage && <Button variant="primary" disabled={busy} onClick={() => void op("tell", { id: o.id, kind: o.news!.kind }).then(said)}>Send this message</Button>}{o.phone && <Button asChild><a target="_blank" rel="noreferrer" href={`https://wa.me/${o.phone.replace(/\D/g, "")}?text=${encodeURIComponent(o.news.text)}`}>Share on your WhatsApp</a></Button>}</div>}
    {edits && moving && <details className="rounded-[10px] border border-line p-3"><summary className="cursor-pointer">Change date or notes</summary><Form className="mt-3 grid gap-2" onSubmit={(e) => { e.preventDefault(); void op("plan", { id: o.id, plan: { readyBy: plan.readyBy || null, workNote: plan.workNote.trim() || null } }); }}><label className={L}>Promised for<input type="date" className="input mt-1.5" value={plan.readyBy} onChange={(e) => setPlan({ ...plan, readyBy: e.target.value })} /></label><label className={L}>Notes for your team<textarea rows={3} maxLength={1000} className="input mt-1.5" value={plan.workNote} onChange={(e) => setPlan({ ...plan, workNote: e.target.value })} /></label><p className="text-sm text-muted">{o.owed > 0 ? "The balance becomes due on the new date. " : ""}Tell the customer if the date moves.</p><Button disabled={busy}>Save</Button></Form></details>}
    {o.invoiceId && <Button asChild><Link href={`/money/${o.invoiceId}`}>{o.owed > 0 && moving ? "Send invoice or record payment" : "Open invoice"}</Link></Button>}
    {note && <p role="status" className="break-words text-sm text-muted">{note}</p>}
    {manage && (isNew || moving) && <Button disabled={busy} onClick={() => { if (confirm("Cancel this order? Its items go back into stock.")) void op("cancel", { id: o.id }); }}>Cancel order</Button>}
    <ErrorText error={error} />
  </aside>;
}

export function Counter({ picks, manage }: { picks: Pick[]; manage: boolean }) {
  const { op, busy, error, setError } = useOrders(), [find, setFind] = useState(""), [done, setDone] = useState<{ id: string; total: string } | null>(null);
  const draft = useDraft("counter", { cart: {} as Record<string, number>, off: "", key: "" }), { cart, off, key } = draft.value;
  const rows = Object.entries(cart).filter(([id]) => picks.some((x) => x.id === id)).map(([id, n]) => ({ p: picks.find((x) => x.id === id)!, n })), currency = rows[0]?.p.currency ?? "NGN", discount = off.trim() ? toMinor(off) : 0, total = rows.reduce((s, r) => s + r.p.price! * r.n, 0) - (discount ?? 0);
  const add = (id: string, n: number) => { setDone(null); const next = Math.max(0, (cart[id] ?? 0) + n), c = { ...cart, [id]: next }; if (!next) delete c[id]; draft.set({ ...draft.value, cart: c, key: key || crypto.randomUUID() }); };
  const sell = async (source: string) => {
    if (discount === null || total <= 0) return setError("Check the discount");
    const r = await op("sell", { sale: { key, currency, source, discount, items: rows.map((x) => ({ variantId: x.p.id, quantity: x.n, unitPrice: x.p.price })) } });
    if (r) { setDone({ id: String(r.id), total: show(total, currency) }); draft.reset(); }
  };
  const shown = picks.filter((p) => p.label.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 60);
  return <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_20rem]">
    <section><label className={L}>Find an item<input type="search" className="input mt-1.5" value={find} onChange={(e) => setFind(e.target.value)} /></label>
      <ul className="mt-3 divide-y divide-line">{shown.map((p) => { const left = p.free - (cart[p.id] ?? 0); return <li key={p.id}><button type="button" disabled={left <= 0 || !p.price || (rows.length > 0 && p.currency !== currency)} onClick={() => add(p.id, 1)} className="grid min-h-14 w-full grid-cols-[1fr_auto] items-center gap-4 py-2 text-left hover:bg-elevated/50 disabled:opacity-50 sm:px-2"><span className="min-w-0"><span className="block truncate font-medium">{p.label}</span><span className="text-sm text-muted">{!p.price ? "No price saved" : left > 0 ? `${left} left` : "None left"}</span></span><span className="tabular-nums">{p.price ? show(p.price, p.currency ?? "NGN") : ""}</span></button></li>; })}</ul></section>
    <section aria-label="This sale" className="lg:sticky lg:top-20 lg:self-start"><h2 className="text-lg font-semibold">This sale</h2>
      {done && <p role="status" className="mt-2">Sold for {done.total}. <Link className="underline" href={`/orders/${done.id}`}>Open the sale</Link></p>}
      {rows.length ? <><ul className="mt-2 divide-y divide-line">{rows.map(({ p, n }) => <li key={p.id} className="flex items-center gap-2 py-2"><span className="min-w-0 flex-1 truncate">{p.label}</span><Button size="sm" aria-label={`One less ${p.label}`} onClick={() => add(p.id, -1)}>−</Button><span className="w-6 text-center tabular-nums">{n}</span><Button size="sm" aria-label={`One more ${p.label}`} disabled={n >= p.free} onClick={() => add(p.id, 1)}>+</Button></li>)}</ul>
        {manage && <label className={`${L} mt-3`}>Discount<input inputMode="decimal" className="input mt-1.5" value={off} onChange={(e) => draft.set({ ...draft.value, off: e.target.value })} /></label>}
        <p className="mt-4 text-3xl font-semibold tabular-nums">{show(Math.max(0, total), currency)}</p><p className="mt-1 text-sm text-muted">Check that the money arrived. A screenshot can be fake.</p>
        <div className="mt-3 grid gap-2">{([["cash", "Paid in cash"], ["transfer", "Paid by transfer"], ["card_terminal", "Paid by card machine"]] as const).map(([k, l]) => <Button key={k} variant="primary" disabled={busy} onClick={() => void sell(k)}>{l}</Button>)}</div></> : !done && <p className="mt-2 text-sm text-muted">Tap an item to add it.</p>}
      <ErrorText error={error} /></section></div>;
}
