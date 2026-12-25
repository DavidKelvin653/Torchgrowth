"use client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { Kept, useDraft } from "@/components/drafts";
import { CURRENCIES, plain, show, toMinor } from "@/lib/minor";

type Item = { name: string; quantity: string; price: string; productId: string | null };
type Content = { items: { name: string; quantity: number; unitPrice: number; productId: string | null }[]; discount: number; delivery: number; taxRate: number; deposit: number; dueOn: string | null; note: string | null };
const blank = (): Item => ({ name: "", quantity: "1", price: "", productId: null }), txt = (n: number) => (n ? plain(n).replace(/\.00$/, "") : "");
/** 0803 123 4567 becomes +2348031234567, the form WhatsApp needs. */
const phoneOf = (p: string) => { const d = p.replace(/[^\d+]/g, ""); return !d ? null : d.startsWith("+") ? d : d.startsWith("0") ? `+234${d.slice(1)}` : `+${d}`; };

export function DocForm({ products, contacts, contactId, source, testOnly, doc }: { products: { id: string; name: string }[]; contacts: { id: string; label: string }[]; contactId: string | null; source: { type: string; id: string } | null; testOnly: boolean; doc?: { id: string; content: Content; currency: string } }) {
  const api = useApi(), { run, busy, error, setError } = useAction(), router = useRouter(), c = doc?.content;
  const draft = useDraft(doc ? null : `invoice:${source?.id ?? contactId ?? "new"}`, { kind: "invoice" as "invoice" | "quote", who: contactId ?? (contacts.length ? "" : "new"), fresh: { name: "", phone: "", email: "" }, items: c ? c.items.map((i) => ({ name: i.name, quantity: String(i.quantity), price: plain(i.unitPrice).replace(/\.00$/, ""), productId: i.productId })) : [blank()], f: { currency: doc?.currency ?? "NGN", discount: txt(c?.discount ?? 0), delivery: txt(c?.delivery ?? 0), tax: c?.taxRate ? String(c.taxRate / 100) : "", deposit: txt(c?.deposit ?? 0), dueOn: c?.dueOn ?? "", note: c?.note ?? "", test: testOnly } }), { kind, who, fresh, items, f } = draft.value, change = (p: Partial<typeof draft.value>) => draft.set({ ...draft.value, ...p });
  const setKind = (v: typeof kind) => change({ kind: v }), setWho = (v: string) => change({ who: v }), setFresh = (v: typeof fresh) => change({ fresh: v }), setItems = (v: Item[]) => change({ items: v }), setF = (v: typeof f) => change({ f: v });
  const set = (n: number, p: Partial<Item>) => setItems(items.map((x, k) => (k === n ? { ...x, ...p } : x)));
  const opt = (s: string) => (s.trim() ? toMinor(s) : 0);
  const sub = items.reduce((n, i) => n + (toMinor(i.price) ?? 0) * (Number(i.quantity) || 0), 0), rate = Math.round(Number(f.tax || 0) * 100), afterDiscount = sub - (opt(f.discount) ?? 0), total = afterDiscount + Math.round((afterDiscount * rate) / 10000) + (opt(f.delivery) ?? 0);
  const save = () => {
    const rows = items.filter((i) => i.name.trim() || i.price.trim()), amounts = [f.discount, f.delivery, f.deposit].map(opt);
    if (!rows.length || rows.some((i) => !i.name.trim() || toMinor(i.price) === null || !/^\d+$/.test(i.quantity) || Number(i.quantity) < 1)) return setError("Give every item a name, a whole quantity and a price such as 12,500");
    if (amounts.some((a) => a === null) || !Number.isFinite(rate)) return setError("Check the discount, delivery, tax and deposit");
    if (!doc && !who) return setError("Choose a customer");
    if (!doc && who === "new" && !fresh.phone.trim() && !fresh.email.trim()) return setError("Add the customer's phone number or email");
    const content = { items: rows.map((i) => ({ name: i.name.trim(), quantity: Number(i.quantity), unitPrice: toMinor(i.price)!, productId: i.productId })), discount: amounts[0], delivery: amounts[1], taxRate: rate, deposit: amounts[2], dueOn: f.dueOn || null, note: f.note.trim() || null };
    void run(async () => {
      if (doc) { await api("/api/payments", { body: { op: "doc.save", id: doc.id, content } }); router.push(`/money/${doc.id}`); return; }
      const contact = who === "new" ? (await api<{ id: string }>("/api/crm/contacts", { body: { contact: { name: fresh.name.trim() || null, phone: phoneOf(fresh.phone), email: fresh.email.trim() || null } } })).id : who;
      const r = await api<{ id: string }>("/api/payments", { body: { op: "doc.create", doc: { kind, contactId: contact, currency: f.currency, test: f.test, content, source } } });
      draft.clear(); router.push(`/money/${r.id}`);
    }, { refresh: false });
  };
  const L = "label !mb-0";
  return <Form className="mt-6 grid max-w-3xl gap-8" onSubmit={(e) => { e.preventDefault(); save(); }}>
    <Kept show={draft.kept} again={draft.reset} />
    {!doc && <section className="grid gap-4"><fieldset className="flex gap-6"><legend className="sr-only">What to create</legend>{(["invoice", "quote"] as const).map((k) => <label key={k} className="flex min-h-11 items-center gap-2"><input type="radio" name="kind" className="size-5" checked={kind === k} onChange={() => setKind(k)} />{k === "invoice" ? "Invoice" : "Quote"}</label>)}</fieldset>
      <label className={L}>Customer<select className="input mt-1.5" value={who} onChange={(e) => setWho(e.target.value)}><option value="" disabled>Choose</option><option value="new">New customer</option>{contacts.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
      {who === "new" && <div className="grid gap-3 sm:grid-cols-3"><label className={L}>Name<input maxLength={120} className="input mt-1.5" value={fresh.name} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} /></label><label className={L}>WhatsApp number<input type="tel" placeholder="0803 123 4567" className="input mt-1.5" value={fresh.phone} onChange={(e) => setFresh({ ...fresh, phone: e.target.value })} /></label><label className={L}>Email<input type="email" className="input mt-1.5" value={fresh.email} onChange={(e) => setFresh({ ...fresh, email: e.target.value })} /></label></div>}</section>}
    <section><h2 className="text-lg font-semibold">Items</h2><datalist id="product-names">{products.map((p) => <option key={p.id} value={p.name} />)}</datalist>
      <ul className="mt-2 grid gap-4">{items.map((i, n) => <li key={n} className="grid grid-cols-[5rem_1fr_auto] items-end gap-3 sm:grid-cols-[1fr_5rem_9rem_auto]"><label className={`${L} col-span-3 sm:col-span-1`}>Item {n + 1}<input list="product-names" maxLength={160} className="input mt-1.5" value={i.name} onChange={(e) => set(n, { name: e.target.value, productId: products.find((p) => p.name === e.target.value)?.id ?? null })} /></label><label className={L}>Quantity<input inputMode="numeric" className="input mt-1.5" value={i.quantity} onChange={(e) => set(n, { quantity: e.target.value })} /></label><label className={L}>Price each<input inputMode="decimal" className="input mt-1.5" value={i.price} onChange={(e) => set(n, { price: e.target.value })} /></label><Button type="button" disabled={items.length === 1} aria-label={`Remove item ${n + 1}`} onClick={() => setItems(items.filter((_, k) => k !== n))}>Remove</Button></li>)}</ul>
      <Button type="button" className="mt-4" onClick={() => setItems([...items, blank()])}>Add item</Button></section>
    <section className="grid gap-3 sm:grid-cols-3"><label className={L}>Discount<input inputMode="decimal" className="input mt-1.5" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></label><label className={L}>Delivery fee<input inputMode="decimal" className="input mt-1.5" value={f.delivery} onChange={(e) => setF({ ...f, delivery: e.target.value })} /></label><label className={L}>Tax (%)<input inputMode="decimal" className="input mt-1.5" value={f.tax} onChange={(e) => setF({ ...f, tax: e.target.value })} /></label><label className={L}>Deposit to pay first<input inputMode="decimal" className="input mt-1.5" value={f.deposit} onChange={(e) => setF({ ...f, deposit: e.target.value })} /></label><label className={L}>Due date<input type="date" className="input mt-1.5" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} /></label>{!doc && <label className={L}>Currency<select className="input mt-1.5" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((x) => <option key={x}>{x}</option>)}</select></label>}
      <label className={`${L} sm:col-span-3`}>Note to the customer<textarea rows={3} maxLength={1000} className="input mt-1.5" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>{!doc && <label className="flex min-h-11 items-center gap-3 sm:col-span-3"><input type="checkbox" className="size-5" checked={f.test} onChange={(e) => setF({ ...f, test: e.target.checked })} />This is a test. It takes only test payments and is left out of your figures.</label>}</section>
    <div className="flex flex-wrap items-center gap-4"><p className="text-xl font-semibold tabular-nums">Total {show(Number.isFinite(total) ? Math.max(0, total) : 0, f.currency)}</p><Button variant="primary" disabled={busy}>{busy ? "Saving…" : doc ? "Save changes" : `Save ${kind}`}</Button></div><ErrorText error={error} />
  </Form>;
}
