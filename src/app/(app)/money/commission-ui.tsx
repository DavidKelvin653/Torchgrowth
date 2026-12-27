"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import { plain, show, toMinor } from "@/lib/minor";

function useCommission() {
  const api = useApi(), a = useAction();
  return { ...a, op: (op: string, body: object = {}) => a.run(() => api<Record<string, unknown>>("/api/commission", { body: { op, ...body } })) };
}
/** "2.5" and "2.5%" become 250. Null when it is not a percentage from 0 to 100. */
const toRate = (t: string) => { const m = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/.exec(t.trim()), n = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : -1; return n >= 0 && n <= 10_000 ? n : null; };
const BAD = "Write a percentage such as 5 or 2.5", L = "label !mb-0", box = "grid w-full gap-3 rounded-[10px] border border-line p-4 sm:max-w-sm";

export function AddSeller({ team }: { team: { id: string; email: string }[] }) {
  const { op, busy, error, setError } = useCommission(), [who, setWho] = useState(team[0]?.id ?? ""), [name, setName] = useState(""), [rate, setRate] = useState("");
  const chosen = team.some((t) => t.id === who) ? who : "", guess = (team.find((t) => t.id === chosen)?.email ?? "").split("@")[0]!;
  return <Form className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_1fr_7rem_auto]" onSubmit={(e) => { e.preventDefault(); const rateBp = toRate(rate); if (rateBp === null) return setError(BAD); void op("seller.save", { seller: { userId: chosen || null, name: name || guess, rateBp } }).then((r) => { if (r) { setName(""); setRate(""); } }); }}>
    <label className={L}>Person<select className="input mt-1.5" value={chosen} onChange={(e) => setWho(e.target.value)}>{team.map((t) => <option key={t.id} value={t.id}>{t.email}</option>)}<option value="">Someone who does not use Torch</option></select></label>
    <label className={L}>Name<input className="input mt-1.5" maxLength={120} required={!chosen} placeholder={guess} value={name} onChange={(e) => setName(e.target.value)} /></label>
    <label className={L}>Percentage<input className="input mt-1.5" required inputMode="decimal" placeholder="5" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
    <Button variant="primary" disabled={busy}>Add</Button><div className="sm:col-span-4"><ErrorText error={error} /></div></Form>;
}
export function SellerForm({ s }: { s: { id: string; name: string; rate: number; active: boolean } }) {
  const { op, busy, error, setError } = useCommission(), [open, setOpen] = useState(false), [name, setName] = useState(s.name), [rate, setRate] = useState(String(s.rate / 100));
  if (!open) return <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Change</Button>;
  const save = (active: boolean) => { const rateBp = toRate(rate); if (rateBp === null) return setError(BAD); void op("seller.save", { seller: { id: s.id, name, rateBp, active } }).then((r) => { if (r) setOpen(false); }); };
  return <Form className={box} onSubmit={(e) => { e.preventDefault(); save(s.active); }}><label className={L}>Name<input className="input mt-1.5" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label><label className={L}>Percentage<input className="input mt-1.5" required inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
    <p className="text-sm text-muted">A new percentage counts for new sales. Sales that already have a payment keep the old one.</p><Button variant="primary" disabled={busy}>Save</Button><Button type="button" disabled={busy} onClick={() => save(!s.active)}>{s.active ? "Stop commission for new sales" : "Start commission again"}</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button><ErrorText error={error} /></Form>;
}
export function PaidForm({ sellerId, name, owed, currency, today, many }: { sellerId: string; name: string; owed: number; currency: string; today: string; many: boolean }) {
  const { op, busy, error, setError } = useCommission(), [id, setId] = useState<string | null>(null), [amount, setAmount] = useState(""), [on, setOn] = useState(today);
  if (!id) return <Button size="sm" variant="primary" onClick={() => { setId(crypto.randomUUID()); setAmount(plain(owed)); setOn(today); }}>I have paid {name.split(/\s+/)[0]!.slice(0, 20)}{many ? ` (${currency})` : ""}</Button>;
  return <Form className={box} onSubmit={(e) => { e.preventDefault(); const n = toMinor(amount); if (!n) return setError("Enter an amount such as 12,500"); void op("paid", { payout: { id, sellerId, currency, amount: n, paidOn: on } }).then((r) => { if (r) setId(null); }); }}>
    <p className="text-sm">This only writes it down, up to {show(owed, currency)}. It is also added to your expenses.</p><label className={L}>Amount paid<input className="input mt-1.5" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label><label className={L}>Paid on<input type="date" className="input mt-1.5" required max={today} value={on} onChange={(e) => setOn(e.target.value)} /></label>
    <Button variant="primary" disabled={busy}>Save</Button><Button type="button" variant="ghost" onClick={() => setId(null)}>Close</Button><ErrorText error={error} /></Form>;
}
export function UndoPaid({ id, what }: { id: string; what: string }) {
  const { op, busy, error } = useCommission();
  return <><Button size="sm" variant="ghost" disabled={busy} aria-label={`Take out ${what}`} onClick={() => { if (confirm(`Take out the payment of ${what}? The expense goes too.`)) void op("paid.undo", { id }); }}>Take out</Button><ErrorText error={error} /></>;
}
export const Statement = ({ text }: { text: string }) => <Button asChild size="sm"><a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Send a summary</a></Button>;
export function CountsForm({ value }: { value: "full" | "each" }) {
  const { op, busy, error } = useCommission();
  return <fieldset className="mt-8" disabled={busy}><legend className="font-medium">When a customer pays in parts, commission counts</legend>{([["full", "when everything is paid"], ["each", "with each payment"]] as const).map(([k, l]) => <label key={k} className="flex min-h-11 items-center gap-3"><input type="radio" name="counts" className="size-5" checked={value === k} onChange={() => void op("counts", { counts: k })} />{l}</label>)}<p className="text-sm text-muted">A change counts for new sales.</p><ErrorText error={error} /></fieldset>;
}
/** One choice, saved at once. */
export function SoldBy({ invoiceId, sellers, value, rate, note }: { invoiceId: string; sellers: { id: string; name: string; rate: number }[]; value: string | null | undefined; rate: number | null; note?: string }) {
  const { op, busy, error, setError } = useCommission(), [typed, setTyped] = useState<string | null>(null), shown = rate === null ? "" : String(rate / 100);
  const set = (sellerId: string | null, rateBp: number | null) => void op("sale.set", { sale: { invoiceId, sellerId, rateBp } }).then(() => setTyped(null));
  return <div className="mt-2"><div className="flex flex-wrap items-end gap-3"><label className={L}>Sold by<select className="input mt-1.5" disabled={busy} value={value === undefined ? "?" : (value ?? "")} onChange={(e) => set(e.target.value || null, null)}>{value === undefined && <option value="?" disabled>Choose</option>}<option value="">No commission</option>{sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    {value && <Form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const r = toRate(typed ?? shown); if (r === null) return setError(BAD); set(value, r); }}><label className={L}>Percentage<input className="input mt-1.5 !w-24" inputMode="decimal" value={typed ?? shown} onChange={(e) => setTyped(e.target.value)} /></label>{typed !== null && typed !== shown && <Button disabled={busy}>Save</Button>}</Form>}</div>{note && <p className="mt-2 text-sm text-muted">{note}</p>}<ErrorText error={error} /></div>;
}
