"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { plain, show, toMinor } from "@/lib/minor";
import { useOrders } from "../orders/ui";

const L = "label !mb-0", CUR = ["NGN", "GHS", "KES", "ZAR", "USD"], txt = (n: number | null) => (n ? plain(n).replace(/\.00$/, "") : "");
type Every = "month" | "year";
type Offer = { id: string; name: string; description: string; month: number | null; year: number | null; currency: string; has: string[] };

// ---- a business's own plan -------------------------------------------------------------------------
export function PlanButtons({ due, payUrl, cancelled, running, agree }: { due: string; payUrl: string | null; cancelled: boolean; running: boolean; agree: string | null }) {
  const { op, busy, error } = useOrders("/api/plan"), [yes, setYes] = useState(false);
  return <div className="grid gap-4">{agree && <label className="flex max-w-prose items-start gap-3 text-sm"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={yes} onChange={(e) => setYes(e.target.checked)} /><span>{agree}</span></label>}
    <div className="flex flex-wrap gap-2">{payUrl && !yes ? <Button asChild variant="primary"><a href={payUrl}>Pay {due}</a></Button> : <Button variant="primary" disabled={busy} onClick={() => void op("pay", { agreed: yes ? agree : null }).then((r) => { if (r) window.location.assign(r.url as string); })}>{yes ? "Agree and pay" : running ? "Pay ahead" : "Continue with Torch"}, {due}</Button>}
    {!cancelled && <Button disabled={busy} onClick={() => { if (confirm("Stop your plan? You keep the time you already have, and nothing is deleted.")) void op("cancel", {}); }}>Stop my plan</Button>}</div><ErrorText error={error} /></div>;
}
export function StopCard({ text }: { text: string }) {
  const { op, busy, error } = useOrders("/api/plan");
  return <div className="flex flex-wrap items-center gap-3"><p className="min-w-0 flex-1 basis-60 text-sm">{text}</p><Button size="sm" disabled={busy} onClick={() => { if (confirm("Stop automatic payment? Your plan goes on, and you pay each invoice yourself.")) void op("autopay.stop", {}); }}>Stop automatic payment</Button><ErrorText error={error} /></div>;
}
export function ChoosePlan({ offers, now, paid }: { offers: Offer[]; now: { id: string; every: Every }; paid: boolean }) {
  const { op, busy, error } = useOrders("/api/plan"), both = offers.some((o) => o.month) && offers.some((o) => o.year), [every, setEvery] = useState<Every>(now.every), list = offers.filter((o) => o[every]);
  return <div className="grid gap-3">{both && <div role="group" aria-label="How often do you pay?" className="flex gap-2">{(["month", "year"] as const).map((e) => <Button key={e} type="button" size="sm" variant={every === e ? "primary" : undefined} aria-pressed={every === e} onClick={() => setEvery(e)}>{e === "month" ? "Every month" : "Every year"}</Button>)}</div>}
    <ul className="divide-y divide-line">{list.map((o) => { const mine = o.id === now.id && every === now.every, save = every === "year" && o.month && o.year ? o.month * 12 - o.year : 0;
      return <li key={o.id} className="flex flex-wrap items-start gap-3 py-4"><div className="min-w-0 flex-1 basis-56"><p className="font-medium">{o.name}</p><p className="tabular-nums">{show(o[every]!, o.currency)} a {every}{save > 0 && <span className="text-sm text-ok">, {show(save, o.currency)} less than paying each month</span>}</p>{o.description && <p className="mt-1 text-sm text-muted">{o.description}</p>}<p className="mt-1 text-sm text-muted">{o.has.join(". ")}</p></div>
        {mine ? <span className="py-2 text-sm font-medium">Your choice</span> : <Button size="sm" disabled={busy} aria-label={`Choose ${o.name}, every ${every}`} onClick={() => { if (!paid || confirm(`Change to ${o.name}? It starts when the time you already paid for ends.`)) void op("choose", { choice: { planId: o.id, every } }); }}>Choose</Button>}</li>; })}</ul><ErrorText error={error} /></div>;
}
export function CodeForm() {
  const { op, busy, error } = useOrders("/api/plan"), [code, setCode] = useState("");
  return <Form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void op("code", { code }).then((r) => { if (r) setCode(""); }); }}><label className={`${L} w-48`}>Discount code<input required maxLength={24} autoCapitalize="characters" className="input mt-1.5" value={code} onChange={(e) => setCode(e.target.value)} /></label><Button disabled={busy}>Use code</Button><ErrorText error={error} /></Form>;
}

// ---- the owner of this installation ----------------------------------------------------------------
export type Edit = { id: string; name: string; description: string; month: number | null; year: number | null; currency: string; features: string[]; limits: Record<string, number>; first: boolean };
export function PlanForm({ plan, features, limits }: { plan: Edit | null; features: Record<string, string>; limits: Record<string, string> }) {
  const { op, busy, error, setError } = useOrders("/api/plans"), [open, setOpen] = useState(false);
  const blank = { name: plan?.name ?? "", description: plan?.description ?? "", month: txt(plan?.month ?? null), year: txt(plan?.year ?? null), currency: plan?.currency ?? "NGN", features: plan?.features ?? Object.keys(features), limits: Object.fromEntries(Object.keys(limits).map((k) => [k, String(plan?.limits[k] ?? "")])) as Record<string, string> };
  const [f, setF] = useState(blank), m = toMinor(f.month), y = toMinor(f.year);
  if (!open) return <div className="flex flex-wrap gap-2"><Button size={plan ? "sm" : undefined} variant={plan ? undefined : "primary"} aria-label={plan ? `Change ${plan.name}` : undefined} onClick={() => { setF(blank); setOpen(true); }}>{plan ? "Change" : "Add a plan"}</Button>{plan && !plan.first && <Button size="sm" disabled={busy} aria-label={`Stop offering ${plan.name}`} onClick={() => { if (confirm(`Stop offering ${plan.name}? Businesses already on it keep it.`)) void op("plan.remove", { id: plan.id }); }}>Stop offering</Button>}<ErrorText error={error} /></div>;
  const save = () => {
    if ((f.month.trim() && !m) || (f.year.trim() && !y) || (!m && !y)) return setError("Write a price such as 5,000 for a month, a year or both");
    if (Object.values(f.limits).some((v) => v.trim() && !/^[1-9]\d*$/.test(v.trim()))) return setError("A limit is a whole number. Leave it empty for no limit.");
    void op("plan", { plan: { id: plan?.id ?? null, name: f.name, description: f.description, priceMonth: m || null, priceYear: y || null, currency: f.currency, features: f.features, limits: Object.fromEntries(Object.entries(f.limits).filter(([, v]) => v.trim()).map(([k, v]) => [k, Number(v)])) } }).then((r) => { if (r) { setOpen(false); if (!plan) setF(blank); } });
  };
  return <Form className="grid w-full max-w-xl gap-4 py-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
    <label className={L}>Name of the plan<input required maxLength={60} className="input mt-1.5" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
    <label className={L}>Who is it for? (optional)<input maxLength={200} className="input mt-1.5" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_7rem]"><label className={L}>Price for one month<input inputMode="decimal" className="input mt-1.5" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} /></label><label className={L}>Price for one year<input inputMode="decimal" className="input mt-1.5" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} /></label><label className={L}>Currency<select className="input mt-1.5" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CUR.map((x) => <option key={x}>{x}</option>)}</select></label></div>
    {m && y && m * 12 > y ? <p className="text-sm text-muted">Paying by the year saves {show(m * 12 - y, f.currency)}.</p> : null}
    <fieldset className="grid gap-2"><legend className="label">What it includes</legend>{Object.entries(features).map(([k, v]) => <label key={k} className="flex min-h-9 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={f.features.includes(k)} onChange={(e) => setF({ ...f, features: e.target.checked ? [...f.features, k] : f.features.filter((x) => x !== k) })} />{v}</label>)}</fieldset>
    <fieldset><legend className="label">Limits. Leave empty for no limit.</legend><div className="grid grid-cols-2 gap-3">{Object.entries(limits).map(([k, v]) => <label key={k} className={L}>{v}<input inputMode="numeric" className="input mt-1.5" value={f.limits[k]} onChange={(e) => setF({ ...f, limits: { ...f.limits, [k]: e.target.value } })} /></label>)}</div></fieldset>
    {plan && <p className="text-sm text-muted">Limits and what is included change for everyone on this plan. A new price is only for those who choose it from now on.</p>}
    <div className="flex gap-2"><Button variant="primary" disabled={busy}>Save plan</Button><Button type="button" onClick={() => setOpen(false)}>Close</Button></div><ErrorText error={error} /></Form>;
}
export function BillingForm({ brands, plans, now, locked }: { brands: { id: string; name: string }[]; plans: { id: string; name: string }[]; now: { workspaceId: string; on: boolean; planId: string; trialDays: number; graceDays: number; autopay: boolean } | null; locked: boolean }) {
  const { op, busy, error, setError } = useOrders("/api/plans"), [saved, setSaved] = useState(false);
  const [f, setF] = useState({ brand: now?.workspaceId ?? brands[0]?.id ?? "", plan: now?.planId ?? plans[0]?.id ?? "", days: String(now?.trialDays ?? 30), grace: String(now?.graceDays ?? 7), autopay: now?.autopay ?? false });
  const save = (on: boolean) => {
    const d = Number(f.days), g = Number(f.grace); setSaved(false);
    if (!/^\d+$/.test(f.days) || d > 90) return setError("Free days can be from 0 to 90"); if (!/^\d+$/.test(f.grace) || g > 60) return setError("Extra days can be from 0 to 60");
    if (on && !now?.on && !confirm(`Start billing the businesses that joined by link, after ${d} free days?`)) return;
    void op("settings", { settings: { workspaceId: f.brand, on, planId: f.plan, trialDays: d, graceDays: g, autopay: f.autopay } }).then((r) => setSaved(Boolean(r)));
  };
  return <Form className="grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); save(now?.on ?? false); }}>
    <label className={L}>New businesses start on<select className="input mt-1.5" value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <div className="grid gap-4 sm:grid-cols-2"><label className={L}>Free days at the start<input required inputMode="numeric" className="input mt-1.5" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></label><label className={L}>Extra days to pay before new work stops<input required inputMode="numeric" className="input mt-1.5" value={f.grace} onChange={(e) => setF({ ...f, grace: e.target.value })} /></label></div>
    {brands.length > 1 && <label className={L}>Which of your brands sends the invoices?<select className="input mt-1.5" value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })}>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
    <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={f.autopay} onChange={(e) => setF({ ...f, autopay: e.target.checked })} /><span>Offer automatic card payments through Paystack. Each business must agree first, and can stop it at any time.{locked && <span className="mt-1 block text-muted">Locked on this server. No card is charged until ALLOW_LIVE_CHARGES is set to true.</span>}</span></label>
    <div className="flex flex-wrap gap-2"><Button variant={now?.on ? "primary" : undefined} disabled={busy}>Save</Button>{now?.on ? <Button type="button" disabled={busy} onClick={() => { if (confirm("Stop billing? Every business can keep using Torch without paying.")) save(false); }}>Stop billing</Button> : <Button type="button" variant="primary" disabled={busy} onClick={() => save(true)}>Start billing</Button>}</div>{saved && <p role="status" className="text-sm text-ok">Saved</p>}<ErrorText error={error} /></Form>;
}
export function CodeMaker({ plans }: { plans: { id: string; name: string }[] }) {
  const { op, busy, error, setError } = useOrders("/api/plans"), empty = { code: "", percent: "20", payments: "3", plan: "", every: "", uses: "", ends: "" }, [f, setF] = useState(empty), n = (s: string) => (/^\d+$/.test(s) ? Number(s) : null);
  const save = () => {
    const percent = n(f.percent), payments = n(f.payments); if (!percent || percent > 90) return setError("The discount can be from 1 to 90 percent. For completely free, use free of charge on the business."); if (!payments || payments > 36) return setError("It can last from 1 to 36 payments"); if (f.uses && !n(f.uses)) return setError("Write how many businesses can use it, or leave it empty");
    void op("code", { promo: { code: f.code, percent, payments, planId: f.plan || null, every: f.every || null, maxUses: n(f.uses), expiresAt: f.ends ? new Date(`${f.ends}T23:59:59`).toISOString() : null } }).then((r) => { if (r) setF(empty); });
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return <Form className="grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><label className={`${L} col-span-2 sm:col-span-1`}>Code<input required maxLength={24} placeholder="LAGOS20" className="input mt-1.5 uppercase" value={f.code} onChange={set("code")} /></label><label className={L}>Percent off<input required inputMode="numeric" className="input mt-1.5" value={f.percent} onChange={set("percent")} /></label><label className={L}>For how many payments<input required inputMode="numeric" className="input mt-1.5" value={f.payments} onChange={set("payments")} /></label>
    <label className={L}>Plan<select className="input mt-1.5" value={f.plan} onChange={set("plan")}><option value="">Any plan</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className={L}>Paid<select className="input mt-1.5" value={f.every} onChange={set("every")}><option value="">By month or year</option><option value="month">By the month</option><option value="year">By the year</option></select></label><label className={L}>How many can use it<input inputMode="numeric" placeholder="No limit" className="input mt-1.5" value={f.uses} onChange={set("uses")} /></label><label className={L}>Last day<input type="date" className="input mt-1.5" value={f.ends} onChange={set("ends")} /></label></div>
    <div><Button variant="primary" disabled={busy}>Make code</Button></div><ErrorText error={error} /></Form>;
}
export function StopCode({ id, code }: { id: string; code: string }) {
  const { op, busy, error } = useOrders("/api/plans");
  return <div><Button size="sm" disabled={busy} aria-label={`Stop ${code}`} onClick={() => { if (confirm(`Stop ${code}? Businesses that already used it keep their discount.`)) void op("code.stop", { id }); }}>Stop</Button><ErrorText error={error} /></div>;
}
export function BusinessActions({ id, name, comp, planId, every, plans }: { id: string; name: string; comp: boolean; planId: string; every: Every; plans: { id: string; name: string; month: boolean; year: boolean }[] }) {
  const { op, busy, error, setError } = useOrders("/api/plans"), [f, setF] = useState({ days: "30", percent: "20", payments: "3", to: `${planId}:${every}` }), whole = (s: string) => (/^[1-9]\d*$/.test(s) ? Number(s) : null);
  return <details className="w-full"><summary className="flex min-h-11 w-fit cursor-pointer items-center text-sm underline underline-offset-2" aria-label={`Change the plan of ${name}`}>Change</summary><div className="grid max-w-xl gap-4 pb-4 pt-2">
    <div className="flex flex-wrap items-end gap-2"><label className={`${L} w-28`}>Free days<input inputMode="numeric" className="input mt-1.5" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></label><Button disabled={busy} onClick={() => { const days = whole(f.days); if (!days || days > 365) return setError("Free days can be from 1 to 365"); if (confirm(`Give ${name} ${days} free days?`)) void op("days", { id, days }); }}>Give free days</Button></div>
    <div className="flex flex-wrap items-end gap-2"><label className={`${L} w-28`}>Percent off<input inputMode="numeric" className="input mt-1.5" value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value })} /></label><label className={`${L} w-28`}>Payments<input inputMode="numeric" className="input mt-1.5" value={f.payments} onChange={(e) => setF({ ...f, payments: e.target.value })} /></label><Button disabled={busy} onClick={() => { const percent = whole(f.percent), payments = whole(f.payments); if (!percent || percent > 90 || !payments || payments > 36) return setError("Use 1 to 90 percent, for 1 to 36 payments"); if (confirm(`Take ${percent}% off the next ${payments} payments of ${name}?`)) void op("discount", { id, discount: { percent, payments } }); }}>Give discount</Button></div>
    <div className="flex flex-wrap items-end gap-2"><label className={`${L} min-w-0 flex-1 basis-56`}>Plan<select className="input mt-1.5" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>{plans.flatMap((p) => (["month", "year"] as const).filter((e) => p[e]).map((e) => <option key={`${p.id}${e}`} value={`${p.id}:${e}`}>{p.name}, paid every {e}</option>))}</select></label><Button disabled={busy || f.to === `${planId}:${every}`} onClick={() => { const [p, e] = f.to.split(":"); if (confirm(`Move ${name} to this plan now? The new price starts with their next payment.`)) void op("move", { id, choice: { planId: p, every: e } }); }}>Move now</Button></div>
    <div><Button disabled={busy} onClick={() => { if (confirm(comp ? `End free use for ${name}? They get some free days first, and then pay like the others.` : `Let ${name} use Torch free of charge, until you end it?`)) void op("free", { id, on: !comp }); }}>{comp ? "End free of charge" : "Make free of charge"}</Button></div><ErrorText error={error} /></div></details>;
}
