"use client";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import { toRate, type Term } from "@/lib/commission";
import { plain, show, toMinor } from "@/lib/minor";

function useCommission() {
  const api = useApi(), a = useAction();
  return { ...a, op: (op: string, body: object = {}) => a.run(() => api<Record<string, unknown>>("/api/commission", { body: { op, ...body } })) };
}
const L = "label !mb-0", box = "grid w-full gap-3 rounded-[10px] border border-line p-4 sm:max-w-sm", tick = "flex min-h-11 items-center gap-3 text-sm";
type How = "percent" | "item" | "sale";
const useTerm = (start: Term | null = null) => { const [how, setHow] = useState<How>(!start || start.type === "percent" ? "percent" : start.per), [value, setValue] = useState(!start ? "" : start.type === "percent" ? String(start.rate_bp / 100) : plain(start.amount)); return { how, setHow, value, setValue }; };
/** The words are what the owner typed. A string is the problem with them. */
const toTerm = (t: { how: How; value: string }, currency: string): Term | string => { if (t.how === "percent") { const r = toRate(t.value); return r === null ? "Write a percentage such as 5 or 2.5" : { type: "percent", rate_bp: r }; } const n = toMinor(t.value); return n === null ? "Write an amount such as 12,500" : { type: "fixed", amount: n, currency, per: t.how }; };
function TermFields({ t, currency }: { t: ReturnType<typeof useTerm>; currency: string }) {
  return <><label className={L}>Commission is<select className="input mt-1.5" value={t.how} onChange={(e) => t.setHow(e.target.value as How)}><option value="percent">a percentage</option><option value="sale">an amount for each sale ({currency})</option><option value="item">an amount for each item ({currency})</option></select></label>
    <label className={L}>{t.how === "percent" ? "Percentage" : "Amount"}<input className="input mt-1.5" required inputMode="decimal" placeholder={t.how === "percent" ? "5" : "10,000"} value={t.value} onChange={(e) => t.setValue(e.target.value)} /></label></>;
}
const People = ({ list }: { list: { id: string; name: string }[] }) => <>{list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</>;

export function AddSeller({ team, currency }: { team: { id: string; email: string }[]; currency: string }) {
  const { op, busy, error, setError } = useCommission(), [who, setWho] = useState(team[0]?.id ?? ""), [name, setName] = useState(""), t = useTerm();
  const chosen = team.some((x) => x.id === who) ? who : "", guess = (team.find((x) => x.id === chosen)?.email ?? "").split("@")[0]!;
  return <Form className="mt-3 grid items-end gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const term = toTerm(t, currency); if (typeof term === "string") return setError(term); void op("seller.save", { seller: { userId: chosen || null, name: name || guess, term } }).then((r) => { if (r) { setName(""); t.setValue(""); } }); }}>
    <label className={L}>Person<select className="input mt-1.5" value={chosen} onChange={(e) => setWho(e.target.value)}>{team.map((x) => <option key={x.id} value={x.id}>{x.email}</option>)}<option value="">Someone who does not use Torch</option></select></label>
    <label className={L}>Name<input className="input mt-1.5" maxLength={120} required={!chosen} placeholder={guess} value={name} onChange={(e) => setName(e.target.value)} /></label>
    <TermFields t={t} currency={currency} /><div><Button variant="primary" disabled={busy}>Add</Button></div><div className="sm:col-span-2"><ErrorText error={error} /></div></Form>;
}
export function SellerForm({ s, currency }: { s: { id: string; name: string; phone: string | null; email: string | null; may: boolean; active: boolean; term: Term | null }; currency: string }) {
  const { op, busy, error, setError } = useCommission(), [open, setOpen] = useState(false), [f, setF] = useState({ name: s.name, phone: s.phone ?? "", email: s.email ?? "", may: s.may }), t = useTerm(s.term);
  if (!open) return <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Change</Button>;
  const save = (active: boolean) => { const term = t.value.trim() ? toTerm(t, currency) : undefined; if (typeof term === "string") return setError(term); void op("seller.save", { seller: { id: s.id, name: f.name, phone: f.phone || null, email: f.email || null, mayMessage: f.may, active, ...(term ? { term } : {}) } }).then((r) => { if (r) setOpen(false); }); };
  return <Form className={box} onSubmit={(e) => { e.preventDefault(); save(s.active); }}><label className={L}>Name<input className="input mt-1.5" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label><TermFields t={t} currency={currency} />
    <p className="text-sm text-muted">A new rate counts for new sales. A sale that already started keeps the old one.</p>
    <label className={L}>WhatsApp number<input className="input mt-1.5" type="tel" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label><label className={L}>Email<input className="input mt-1.5" type="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
    <label className={tick}><input type="checkbox" className="size-5 shrink-0" checked={f.may} onChange={(e) => setF({ ...f, may: e.target.checked })} />They agreed to get messages about their commission</label>
    <Button variant="primary" disabled={busy}>Save</Button><Button type="button" disabled={busy} onClick={() => save(!s.active)}>{s.active ? "Stop commission for new sales" : "Start commission again"}</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button><ErrorText error={error} /></Form>;
}
export function RateForm({ sellers, products, kinds, currency }: { sellers: { id: string; name: string }[]; products: { id: string; name: string }[]; kinds: [string, string][]; currency: string }) {
  const { op, busy, error, setError } = useCommission(), [what, setWhat] = useState(""), [who, setWho] = useState(""), t = useTerm();
  return <Form className="mt-4 grid items-end gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const term = toTerm(t, currency); if (typeof term === "string") return setError(term); const [k, v] = what.split(":"); void op("rate", { rate: { sellerId: who || null, productId: k === "p" ? v : null, productKind: k === "k" ? v : null, term } }).then((r) => { if (r) t.setValue(""); }); }}>
    <label className={L}>For<select className="input mt-1.5" value={what} onChange={(e) => setWhat(e.target.value)}><option value="">everything sold</option>{kinds.map(([k, l]) => <option key={k} value={`k:${k}`}>{l}</option>)}{products.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</select></label>
    <label className={L}>Sold by<select className="input mt-1.5" value={who} onChange={(e) => setWho(e.target.value)}><option value="">everyone</option><People list={sellers} /></select></label><TermFields t={t} currency={currency} /><div><Button disabled={busy}>Save rate</Button></div><div className="sm:col-span-2"><ErrorText error={error} /></div></Form>;
}
/** Percentages typed per person. A string is what is wrong. */
const toShares = (s: Record<string, string>) => { const l = Object.entries(s).filter(([, v]) => v.trim()).map(([sellerId, v]) => ({ sellerId, shareBp: toRate(v) })); return l.some((x) => !x.shareBp) ? "Write each share as a percentage such as 60" : l.reduce((a, x) => a + x.shareBp!, 0) !== 10_000 ? "The shares must add up to 100" : l; };
const ShareFields = ({ sellers, v, set }: { sellers: { id: string; name: string }[]; v: Record<string, string>; set: (v: Record<string, string>) => void }) => <fieldset className="grid gap-2"><legend className="mb-1 text-sm font-medium">Each share in percent, 100 together</legend>{sellers.map((s) => <label key={s.id} className="flex min-h-11 items-center justify-between gap-3 text-sm"><span className="min-w-0 break-words">{s.name}</span><input className="input !w-24 shrink-0" inputMode="decimal" placeholder="0" value={v[s.id] ?? ""} onChange={(e) => set({ ...v, [s.id]: e.target.value })} /></label>)}</fieldset>;
export function TeamForm({ sellers }: { sellers: { id: string; name: string }[] }) {
  const { op, busy, error, setError } = useCommission(), [name, setName] = useState(""), [v, set] = useState<Record<string, string>>({}), [auto, setAuto] = useState(true);
  return <Form className={`mt-4 ${box}`} onSubmit={(e) => { e.preventDefault(); const members = toShares(v); if (typeof members === "string") return setError(members); void op("team.add", { team: { name, auto, members } }).then((r) => { if (r) { setName(""); set({}); } }); }}>
    <label className={L}>Team name<input className="input mt-1.5" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label><ShareFields sellers={sellers} v={v} set={set} />
    <label className={tick}><input type="checkbox" className="size-5 shrink-0" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Share every sale that one of them makes</label><Button disabled={busy}>Add team</Button><ErrorText error={error} /></Form>;
}
export function GoalForm({ sellers, teams, currency }: { sellers: { id: string; name: string }[]; teams: { id: string; name: string }[]; currency: string }) {
  const { op, busy, error, setError } = useCommission(), [f, setF] = useState({ who: "", period: "month", metric: "collected", goal: "", reward: "fixed", value: "" }), set = (o: Partial<typeof f>) => setF({ ...f, ...o });
  return <Form className="mt-6 grid items-end gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault();
    const goal = f.metric === "collected" ? toMinor(f.goal) : /^\d{1,6}$/.test(f.goal.trim()) ? Number(f.goal) : null, value = f.reward === "fixed" ? toMinor(f.value) : toRate(f.value); if (!goal) return setError(f.metric === "collected" ? "Write the goal as an amount such as 5,000,000" : "Write the goal as a number such as 10"); if (!value) return setError(f.reward === "fixed" ? "Write the bonus as an amount such as 50,000" : "Write the bonus as a percentage such as 1");
    const [k, id] = f.who.split(":"); void op("goal.add", { goal: { name: `${f.metric === "collected" ? `${show(goal, currency)} collected` : `${goal} ${goal === 1 ? "sale" : "sales"}`} in a ${f.period}`, sellerId: k === "s" ? id : null, teamId: k === "t" ? id : null, period: f.period, metric: f.metric, goal, currency, reward: f.reward === "fixed" ? { type: "fixed", amount: value } : { type: "percent", rateBp: value } } }).then((r) => { if (r) set({ goal: "", value: "" }); }); }}>
    <label className={L}>Goal for<select className="input mt-1.5" value={f.who} onChange={(e) => set({ who: e.target.value })}><option value="">each person</option>{teams.map((t) => <option key={t.id} value={`t:${t.id}`}>{t.name}, together</option>)}{sellers.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.name}</option>)}</select></label>
    <label className={L}>Every<select className="input mt-1.5" value={f.period} onChange={(e) => set({ period: e.target.value })}><option value="month">month</option><option value="quarter">three months</option></select></label>
    <label className={L}>Counts<select className="input mt-1.5" value={f.metric} onChange={(e) => set({ metric: e.target.value })}><option value="collected">money collected ({currency})</option><option value="sales">sales paid in full</option></select></label>
    <label className={L}>Goal<input className="input mt-1.5" required inputMode="decimal" value={f.goal} onChange={(e) => set({ goal: e.target.value })} /></label>
    <label className={L}>Bonus is<select className="input mt-1.5" value={f.reward} onChange={(e) => set({ reward: e.target.value })}><option value="fixed">an amount ({currency})</option><option value="percent">a percentage of what they collected</option></select></label>
    <label className={L}>Bonus<input className="input mt-1.5" required inputMode="decimal" value={f.value} onChange={(e) => set({ value: e.target.value })} /></label><div><Button disabled={busy}>Add goal</Button></div><div className="sm:col-span-2"><ErrorText error={error} /></div></Form>;
}
export function SettingsForm({ value }: { value: { counts: "full" | "each"; holdDays: number } }) {
  const { op, busy, error, setError } = useCommission(), [days, setDays] = useState(String(value.holdDays)), save = (o: Partial<typeof value>) => void op("settings", { settings: { ...value, ...o } });
  return <Form onSubmit={(e) => { e.preventDefault(); if (!/^\d{1,2}$/.test(days.trim()) || Number(days) > 90) return setError("Write a number of days from 0 to 90"); save({ holdDays: Number(days) }); }}><fieldset disabled={busy}><legend className="text-sm font-medium">When a customer pays in parts, commission counts</legend>{([["each", "with each payment, in step with the money"], ["full", "when everything is paid"]] as const).map(([k, l]) => <label key={k} className={tick}><input type="radio" name="counts" className="size-5 shrink-0" checked={value.counts === k} onChange={() => save({ counts: k })} />{l}</label>)}
    <div className="mt-3 flex flex-wrap items-end gap-2"><label className={L}>Days to wait before it can be paid, in case of a refund<input className="input mt-1.5 !w-24" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>{days !== String(value.holdDays) && <Button>Save</Button>}</div></fieldset><p className="mt-2 text-sm text-muted">A change counts for new sales and new payments.</p><ErrorText error={error} /></Form>;
}
export function StopButton({ op: name, id, what, label = "Stop", body }: { op: string; id?: string; what: string; label?: string; body?: object }) {
  const { op, busy, error } = useCommission();
  return <span><Button size="sm" variant="ghost" disabled={busy} aria-label={`${label}: ${what}`} onClick={() => { if (confirm(`${label}: ${what}?`)) void op(name, body ?? { id }); }}>{label}</Button><ErrorText error={error} /></span>;
}
type Item = { source: string; sellerId: string; currency: string; amount: number; text: string; seller: string; label: string; customer: string | null; href: string | null; own: boolean; may: boolean };
/** Sends back exactly what is on the screen, so a changed amount is never approved by surprise. */
export function Approvals({ items, title, declined = false }: { items: Item[]; title?: string; declined?: boolean }) {
  const { op, busy, error } = useCommission(), [tell, setTell] = useState(true), [note, setNote] = useState<string[]>([]), can = items.filter((i) => !i.own), asks = !declined && can.some((i) => i.may);
  const go = (decision: "approve" | "decline" | "reopen", l: Item[]) => void op("decide", { decision: { decision, tell: asks && tell && decision === "approve", items: l.map(({ source, sellerId, currency, amount }) => ({ source, sellerId, currency, amount })) } }).then((r) => setNote((r?.told as string[] | undefined) ?? []));
  const sums = new Map<string, number>(); for (const i of can) sums.set(i.currency, (sums.get(i.currency) ?? 0) + i.amount);
  return <section aria-label={title ?? "Declined commission"} className={title ? "mt-6 rounded-[14px] border border-line p-4" : ""}>{title && <h3 className="text-lg font-semibold">{title}</h3>}
    <ul className="divide-y divide-line">{items.map((i) => <li key={i.source + i.sellerId + i.currency} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"><span className="min-w-0 break-words"><b className="font-medium">{i.seller}</b>, <span className="tabular-nums">{i.text}</span><span className="block text-sm text-muted">{i.href ? <Link className="underline" href={i.href}>{i.label}</Link> : i.label}{i.customer ? `, ${i.customer}` : ""}</span></span>
      {i.own ? <span className="text-sm text-muted">Someone else decides about yours</span> : <span className="flex gap-2">{declined ? <Button size="sm" disabled={busy} onClick={() => go("reopen", [i])}>Look at it again</Button> : <><Button size="sm" disabled={busy} aria-label={`Approve ${i.text} for ${i.seller}, ${i.label}`} onClick={() => go("approve", [i])}>Approve</Button><Button size="sm" variant="ghost" disabled={busy} aria-label={`Decline ${i.text} for ${i.seller}, ${i.label}`} onClick={() => { if (confirm(`Decline ${i.text} for ${i.seller}?`)) go("decline", [i]); }}>Decline</Button></>}</span>}</li>)}</ul>
    {asks && <label className={tick}><input type="checkbox" className="size-5 shrink-0" checked={tell} onChange={(e) => setTell(e.target.checked)} />Tell them by WhatsApp or email</label>}
    {!declined && can.length > 1 && can.length <= 200 && <Button className="mt-2" variant="primary" disabled={busy} onClick={() => go("approve", can)}>Approve all, {[...sums].map(([c, v]) => show(v, c)).join(" and ")}</Button>}{note.map((x) => <p key={x} role="status" className="mt-2 text-sm">{x}</p>)}<ErrorText error={error} /></section>;
}
type Line = { source: string; label: string; amount: number };
export function PaidForm({ sellerId, name, lines, payable, currency, today, many, may }: { sellerId: string; name: string; lines: Line[]; payable: number; currency: string; today: string; many: boolean; may: boolean }) {
  const { op, busy, error, setError } = useCommission(), [id, setId] = useState<string | null>(null), [f, setF] = useState({ method: "transfer", reference: "", on: today, tell: true }), [leave, setLeave] = useState<string[]>([]);
  const amount = payable - lines.filter((l) => leave.includes(l.source)).reduce((n, l) => n + l.amount, 0);
  if (!id) return <Button size="sm" variant="primary" onClick={() => setId(crypto.randomUUID())}>I have paid {name.split(/\s+/)[0]!.slice(0, 20)}{many ? ` (${currency})` : ""}</Button>;
  return <Form className={box} onSubmit={(e) => { e.preventDefault(); if (amount <= 0) return setError("Choose something to pay"); void op("paid", { payout: { id, sellerId, currency, amount, paidOn: f.on, method: f.method, reference: f.reference || null, leave, tell: may && f.tell } }).then((r) => { if (r) setId(null); }); }}>
    <p className="text-2xl font-semibold tabular-nums">{show(amount, currency)}</p><p className="text-sm">This only writes down money you already paid yourself. Torch sends no money. It is also added to your expenses.</p>
    {lines.length > 1 && <details><summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">What it is for ({lines.length - leave.length})</summary>{lines.map((l) => <label key={l.source} className={`${tick} justify-between`}><span className="flex min-w-0 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" disabled={l.amount < 0} checked={!leave.includes(l.source)} onChange={(e) => setLeave(e.target.checked ? leave.filter((x) => x !== l.source) : [...leave, l.source])} /><span className="min-w-0 break-words">{l.label}</span></span><span className="shrink-0 tabular-nums">{show(l.amount, currency)}</span></label>)}</details>}
    <label className={L}>Paid by<select className="input mt-1.5" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="transfer">bank transfer</option><option value="cash">cash</option><option value="other">another way</option></select></label>
    <label className={L}>Reference (if there is one)<input className="input mt-1.5" maxLength={120} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label><label className={L}>Paid on<input type="date" className="input mt-1.5" required max={today} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /></label>
    {may && <label className={tick}><input type="checkbox" className="size-5 shrink-0" checked={f.tell} onChange={(e) => setF({ ...f, tell: e.target.checked })} />Tell them by WhatsApp or email</label>}
    <Button variant="primary" disabled={busy}>Save</Button><Button type="button" variant="ghost" onClick={() => setId(null)}>Close</Button><ErrorText error={error} /></Form>;
}
export function UndoPaid({ id, what }: { id: string; what: string }) {
  const { op, busy, error } = useCommission();
  return <><Button size="sm" variant="ghost" disabled={busy} aria-label={`Take out ${what}`} onClick={() => { if (confirm(`Take out the payment of ${what}? The expense goes too.`)) void op("paid.undo", { id }); }}>Take out</Button><ErrorText error={error} /></>;
}
export const PrintButton = () => <Button size="sm" onClick={() => window.print()}>Print or save as PDF</Button>;

type Part = { sellerId: string; shareBp: number };
/** One choice, saved at once. Sharing a sale or a rate for this sale alone is folded away. `value`: null is not decided, an empty list is no commission. */
export function SoldBy({ invoiceId, currency, sellers, teams, value, own, note }: { invoiceId: string; currency: string; sellers: { id: string; name: string }[]; teams: { id: string; name: string; members: Part[] }[]; value: Part[] | null; own: Term | null; note?: string }) {
  const { op, busy, error, setError } = useCommission(), t = useTerm(own), typed = (v: Part[] | null) => Object.fromEntries((v ?? []).map((x) => [x.sellerId, String(x.shareBp / 100)])), [v, setV] = useState(typed(value));
  const save = (shares: Part[], rate: Term | null) => void op("sale.set", { sale: { invoiceId, shares, own: rate } }).then((r) => { if (r) setV(typed(shares)); }), same = (a: Part[], b: Part[]) => a.length === b.length && a.every((x) => b.some((y) => y.sellerId === x.sellerId && y.shareBp === x.shareBp));
  const team = value && teams.find((x) => same(x.members, value)), shown = value === null ? "?" : !value.length ? "" : value.length === 1 ? value[0]!.sellerId : team ? `t:${team.id}` : "shared";
  return <div className="mt-2 max-w-md"><label className={L}>Sold by<select className="input mt-1.5" disabled={busy} value={shown} onChange={(e) => { const x = e.target.value; save(!x ? [] : x.startsWith("t:") ? teams.find((y) => `t:${y.id}` === x)!.members : [{ sellerId: x, shareBp: 10_000 }], x ? own : null); }}>{shown === "?" && <option value="?" disabled>Choose</option>}{shown === "shared" && <option value="shared" disabled>{value!.map((x) => `${sellers.find((s) => s.id === x.sellerId)?.name ?? "?"} ${x.shareBp / 100}%`).join(", ")}</option>}<option value="">No commission</option><People list={sellers} />{teams.map((x) => <option key={x.id} value={`t:${x.id}`}>{x.name} (team)</option>)}</select></label>
    {value && value.length > 0 && <details className="mt-1"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">{own ? "This sale has its own rate" : "Share it, or another rate for this sale"}</summary><Form className="grid gap-3 pb-2" onSubmit={(e) => { e.preventDefault(); const l = toShares(v), rate = t.value.trim() ? toTerm(t, currency) : null; if (typeof l === "string") return setError(l); if (typeof rate === "string") return setError(rate); save(l as Part[], rate); }}>
      {sellers.length > 1 && <ShareFields sellers={sellers} v={v} set={setV} />}<label className={L}>Rate for this sale is<select className="input mt-1.5" value={t.how} onChange={(e) => t.setHow(e.target.value as How)}><option value="percent">a percentage</option><option value="sale">an amount for the sale ({currency})</option><option value="item">an amount for each item ({currency})</option></select></label><label className={L}>Rate for this sale<input className="input mt-1.5" inputMode="decimal" placeholder="Usual rate" value={t.value} onChange={(e) => t.setValue(e.target.value)} /></label><Button disabled={busy}>Save commission</Button></Form></details>}
    {note && <p className="mt-2 text-sm text-muted">{note}</p>}<ErrorText error={error} /></div>;
}
