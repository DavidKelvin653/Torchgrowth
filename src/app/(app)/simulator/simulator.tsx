"use client";
import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button, cn } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { problems, simulate, TEMPLATES, type Range, type SimResult, type Template } from "@/domain/simulator";

type Saved = { id: string; name: string; template: string; inputs: Record<string, Range>; mid: number; chance: number };
const start = (t: Template) => Object.fromEntries(t.fields.map((f) => [f.key, [...f.start] as Range]));
const UNIT = { percent: "%", count: "", months: "months", money: "" };

export function Simulator({ currency, history, saved }: { currency: string | null; history: Record<string, { value: number; from: string }>; saved: Saved[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [id, setId] = useState(TEMPLATES[0]!.id);
  const t = TEMPLATES.find((x) => x.id === id)!;
  const [inputs, setInputs] = useState<Record<string, Range>>(() => start(t));
  const [touched, setTouched] = useState<Record<string, "you" | "history">>({});
  const [name, setName] = useState("");
  const bad = problems(t, inputs);
  const result = useMemo(() => (problems(t, inputs).length ? null : simulate(t.id, inputs)), [t, inputs]);
  const pick = (n: string, v?: Record<string, Range>) => { const x = TEMPLATES.find((y) => y.id === n)!; setId(n); setInputs(v ?? start(x)); setTouched(v ? Object.fromEntries(x.fields.map((f) => [f.key, "you" as const])) : {}); setName(""); };
  const set = (k: string, i: number, v: string) => { setInputs((s) => { const r = [...s[k]!] as Range; r[i] = v === "" ? NaN : Number(v); return { ...s, [k]: r }; }); setTouched((s) => ({ ...s, [k]: "you" })); };
  const untouched = t.fields.filter((f) => !touched[f.key]).length;
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">{t.question}</h1>
      <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Decision type">{TEMPLATES.map((x) => <button key={x.id} aria-pressed={x.id === id} onClick={() => pick(x.id)} className={cn("chip shrink-0", x.id === id && "chip-on")}>{x.label}</button>)}</div>
      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <section aria-label="Assumptions">
          <h2 className="text-lg font-semibold">Your assumptions</h2>
          <p className="mt-1 text-sm text-muted">{untouched ? `${untouched} of ${t.fields.length} are still example values. Replace them with your own.` : "Every value was set by you or taken from your records."}</p>
          <div className="mt-4 grid grid-cols-[1fr_1fr_1fr] gap-x-2 text-xs text-muted" aria-hidden><span>Low</span><span>Likely</span><span>High</span></div>
          {t.fields.map((f) => { const h = history[f.key]; return (
            <fieldset key={f.key} className="border-t border-line py-3"><legend className="sr-only">{f.label}</legend>
              <p className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-medium">{f.label}{(f.unit === "money" ? currency : UNIT[f.unit]) ? ` (${f.unit === "money" ? currency : UNIT[f.unit]})` : ""}<span className={cn("text-xs font-normal", touched[f.key] ? "text-muted" : "text-warn")}>{touched[f.key] === "history" ? "from your records" : touched[f.key] ? "your estimate" : "example"}</span></p>
              <div className="grid grid-cols-3 gap-2">{(["low", "likely", "high"] as const).map((l, i) => <input key={l} aria-label={`${f.label}, ${l}`} className="input !min-h-10" type="number" inputMode="decimal" min={0} step="any" value={Number.isNaN(inputs[f.key]![i]) ? "" : inputs[f.key]![i]} onChange={(e) => set(f.key, i, e.target.value)} />)}</div>
              {f.help && <p className="mt-1 text-xs text-muted">{f.help}</p>}
              {h && touched[f.key] !== "history" && <button type="button" className="mt-1 text-xs font-medium text-ember" onClick={() => { setInputs((s) => ({ ...s, [f.key]: [h.value * 0.8, h.value, h.value * 1.2].map((x) => Math.round(x * 100) / 100) as Range })); setTouched((s) => ({ ...s, [f.key]: "history" })); }}>Use yours: {h.value}{f.unit === "percent" ? "%" : ""} ±20% ({h.from})</button>}
            </fieldset>); })}
        </section>
        <section aria-label="Result" aria-live="polite" className="min-w-0">{result ? <Result r={result} currency={currency} /> : <p role="alert" className="text-warn">{bad[0]}</p>}
          {result && <Form className="mt-8 flex flex-wrap items-end gap-2 border-t border-line pt-5" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/simulator", { body: { name, template: id, inputs } }); setName(""); }); }}><label className="label !mb-0 min-w-0 flex-1 basis-52">Save this scenario<input className="input mt-1.5" placeholder="e.g. Launch with a small budget" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label><Button disabled={busy || !name.trim()}>Save</Button></Form>}
          <ErrorText error={error} />
        </section>
      </div>
      {saved.length > 0 && <section className="mt-12"><h2 className="text-lg font-semibold">Compare saved scenarios</h2><table className="mt-2 w-full text-sm"><thead className="text-left text-muted"><tr><th className="py-2 font-normal">Scenario</th><th className="text-right font-normal">Realistic</th><th className="text-right font-normal">Above zero</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{saved.map((s) => <tr key={s.id} className="border-t border-line"><td className="py-2.5"><button className="text-left font-medium hover:text-ember" onClick={() => { pick(s.template, s.inputs); window.scrollTo({ top: 0 }); }}>{s.name}</button><span className="block text-xs text-muted">{TEMPLATES.find((x) => x.id === s.template)?.label}</span></td><td className="text-right">{fmt(s.mid, currency)}</td><td className="text-right">{Math.round(s.chance * 100)}%</td><td className="w-12 text-right"><button aria-label={`Delete ${s.name}`} className="inline-grid size-10 place-items-center text-muted hover:text-bad" onClick={() => void run(() => api(`/api/simulator?id=${s.id}`, { method: "DELETE" }))}><Trash2 size={16} /></button></td></tr>)}</tbody></table></section>}
    </>
  );
}

function fmt(v: number, currency: string | null) { const n = Math.abs(v) < 0.5 ? 0 : v; return currency ? new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 }).format(n) : Math.round(n).toLocaleString("en-GB"); }

function Result({ r, currency }: { r: SimResult; currency: string | null }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(...r.histogram.map((b) => b.share), 0.0001), W = 640, H = 170, w = W / r.histogram.length;
  const lo = r.histogram[0]!.from, hi = r.histogram[r.histogram.length - 1]!.to, zero = lo < 0 && hi > 0 ? ((0 - lo) / (hi - lo)) * W : null;
  const swing = r.sensitivity[0]?.swing ?? 1;
  const b = at === null ? null : r.histogram[at]!;
  return (
    <>
      <p className="text-sm text-muted">Realistic change in profit</p>
      <p className="mt-1 text-5xl font-semibold tracking-tight">{fmt(r.scenarios[1]!.profit, currency)}</p>
      <p className="mt-2 text-muted">With these assumptions, {Math.round(r.chanceOfProfit * 100)}% of {r.draws.toLocaleString("en-GB")} simulated outcomes end above zero.</p>
      <dl className="mt-6 grid grid-cols-3 gap-4 border-y border-line py-4">{r.scenarios.map((s) => <div key={s.name}><dt className="text-xs text-muted sm:text-sm">{s.name}</dt><dd className="mt-1 text-lg font-semibold sm:text-xl">{fmt(s.profit, currency)}</dd></div>)}</dl>
      <figure className="mt-6"><figcaption className="mb-2 flex justify-between gap-3 text-sm"><span className="font-medium">Spread of outcomes</span><span className="text-muted">{b ? `${fmt(b.from, currency)} to ${fmt(b.to, currency)}: ${(b.share * 100).toFixed(1)}%` : ""}</span></figcaption>
        <svg viewBox={`0 0 ${W} ${H + 4}`} className="w-full touch-none" role="img" aria-label={`Simulated profit ranges from ${fmt(lo, currency)} to ${fmt(hi, currency)}`} onPointerLeave={() => setAt(null)} onPointerMove={(e) => { const box = e.currentTarget.getBoundingClientRect(); setAt(Math.min(r.histogram.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * r.histogram.length)))); }}>
          {r.histogram.map((x, i) => { const h = (x.share / top) * (H - 6), rad = Math.min(4, h); return h > 0.4 ? <path key={i} d={`M${i * w + 1},${H} v${-(h - rad)} q0,${-rad} ${rad},${-rad} h${w - 2 - 2 * rad} q${rad},0 ${rad},${rad} v${h - rad} z`} fill="var(--chart-1)" opacity={at === null || at === i ? 1 : 0.55} /> : null; })}
          <line x1={0} x2={W} y1={H} y2={H} stroke="var(--color-line)" />{zero !== null && <line x1={zero} x2={zero} y1={0} y2={H} stroke="var(--color-fg)" strokeDasharray="3 4" />}
        </svg>
        <div className="mt-1 flex justify-between text-xs text-muted"><span>{fmt(lo, currency)}</span>{zero !== null && <span>Dashed line: zero</span>}<span>{fmt(hi, currency)}</span></div></figure>
      {r.sensitivity.length > 0 && <div className="mt-8"><h3 className="font-medium">What matters most</h3><p className="text-sm text-muted">How far profit moves when one assumption goes from low to high.</p><ul className="mt-3 space-y-2.5">{r.sensitivity.slice(0, 5).map((s) => <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm"><span className="truncate">{s.label}</span><span className="text-muted">{fmt(Math.min(s.low, s.high), currency)} to {fmt(Math.max(s.low, s.high), currency)}</span><span className="col-span-2 mt-1 h-1.5 overflow-hidden rounded-full bg-elevated"><span className="block h-full rounded-full" style={{ width: `${(s.swing / swing) * 100}%`, background: "var(--chart-1)" }} /></span></li>)}</ul></div>}
      <p className="mt-6 text-sm text-muted">This is arithmetic on your assumptions, not a forecast. Pessimistic and optimistic are the 10th and 90th percentile.</p>
    </>
  );
}
