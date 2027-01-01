"use client";
import { useEffect, useRef, useState } from "react";
import { Button, cn, fmtDate } from "@/components/ui";
import { ErrorText, Form, useReady } from "@/components/client";
import { options, QUESTIONS, type Answers, type Option } from "@/path/routes";
import { STAGES } from "@/path/milestones";
import { usePath } from "./op";

type Before = { id: string; title: string; done: number; at: string }[];
export function Before({ list, tz }: { list: Before; tz: string }) {
  const { op, busy, error } = usePath(); if (!list.length) return null;
  return <section aria-label="Earlier directions" className="mt-12"><h2 className="text-lg font-semibold">Earlier directions</h2><p className="text-sm text-muted">Everything you did there is kept.</p>
    <ul className="mt-2 divide-y divide-line border-y border-line">{list.map((b) => <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"><span className="min-w-0 flex-1 basis-48"><span className="block">{b.title}</span><span className="block text-sm text-muted">{b.done} {b.done === 1 ? "step" : "steps"} done, left on {fmtDate(b.at, tz, false)}</span></span><Button size="sm" disabled={busy} onClick={() => void op("return", { id: b.id })}>Go back to this</Button></li>)}</ul><ErrorText error={error} /></section>;
}

/** One question at a time. Every one can be skipped, and the options can be seen after any of them. */
export function Discovery({ start, canKeep, before, tz }: { start: Answers; canKeep: boolean; before: Before; tz: string }) {
  const { op, busy, error } = usePath(), ready = useReady(), [a, setA] = useState(start), [at, setAt] = useState(canKeep && Object.keys(start).length ? QUESTIONS.length : Math.max(...QUESTIONS.map((x, i) => (start[x.id] === undefined ? 0 : i + 1)))), [round, setRound] = useState(0), [mine, setMine] = useState<string[]>([]), [go, setGo] = useState(false), title = useRef<HTMLHeadingElement>(null), moved = useRef(false), line = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => { if (moved.current) title.current?.focus(); moved.current = true; }, [at, go]);
  const step = (to: number, next = a) => { setA(next); setAt(to); setGo(false); setMine([]); setRound(0); /* one after the other: on a slow line an older answer must not arrive last */ line.current = line.current.then(() => op("answers", { answers: next })); };
  const keep = canKeep && <Button type="button" size="sm" disabled={busy} onClick={() => void op("keep")}>Keep my present direction</Button>;
  const h1 = "text-balance text-3xl font-semibold leading-tight tracking-tight outline-none sm:text-4xl";
  if (at < QUESTIONS.length) {
    const x = QUESTIONS[at]!, now = a[x.id];
    return <div className="max-w-2xl py-4 sm:py-10" inert={!ready}><p className="text-sm text-muted">Question {at + 1} of {QUESTIONS.length}</p><h1 ref={title} tabIndex={-1} className={cn(h1, "mt-2")}>{x.ask}</h1>{x.why && <p className="mt-2 text-muted">{x.why}</p>}
      {x.pick ? <ul className="mt-6 divide-y divide-line border-y border-line">{x.pick.map(([v, label]) => <li key={v}><button type="button" aria-pressed={now === v} onClick={() => step(at + 1, { ...a, [x.id]: v })} className={cn("flex min-h-14 w-full items-center py-3 text-left text-lg hover:text-ember", now === v && "text-ember")}>{label}</button></li>)}</ul>
        : <Form key={x.id} className="mt-6 grid gap-3" onSubmit={(e) => { e.preventDefault(); const t = String(new FormData(e.currentTarget).get("t") ?? "").trim(), next = { ...a }; if (t) Object.assign(next, { [x.id]: t }); else delete next[x.id]; step(at + 1, next); }}><label><span className="sr-only">{x.ask}</span><textarea name="t" className="input" rows={2} maxLength={300} defaultValue={String(now ?? "")} aria-describedby="hint" /></label><p id="hint" className="text-sm text-muted">{x.hint}</p><div><Button variant="primary">Next</Button></div></Form>}
      <div className="mt-6 flex flex-wrap items-center gap-2">{at > 0 && <Button type="button" size="sm" onClick={() => setAt(at - 1)}>Back</Button>}<Button type="button" size="sm" onClick={() => setAt(at + 1)}>Skip</Button>{at > 0 && at < QUESTIONS.length - 1 && <Button type="button" size="sm" onClick={() => step(QUESTIONS.length)}>Show my options now</Button>}{keep}</div>
      <p className="mt-6 text-sm text-muted">Your answers stay in this account. You can change them at any time.</p><ErrorText error={error} />{at === 0 && <Before list={before} tz={tz} />}</div>;
  }
  const all = options(a), pages = Math.ceil(all.length / 3), show = all.slice((round % pages) * 3, (round % pages) * 3 + 3), chosen = mine.map((id) => all.find((o) => o.id === id)!).filter(Boolean);
  if (go && chosen[0]) return <div className="max-w-2xl py-4 sm:py-10"><h1 ref={title} tabIndex={-1} className={h1}>Make it yours</h1><p className="mt-2 text-muted">{chosen.map((c) => c.title).join(", and ")}</p>
    <Form className="mt-6 grid gap-4" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); await line.current; void op("choose", { route: chosen[0]!.id, also: chosen[1]?.id ?? null, answers: a, audience: f.get("audience"), problem: f.get("problem"), stage: f.get("stage") }); }}>
      <label><span className="label">Who is it for?</span><textarea name="audience" className="input" rows={2} required minLength={3} maxLength={200} defaultValue={chosen[0].customer} /></label><label><span className="label">What problem do they have?</span><textarea name="problem" className="input" rows={2} required minLength={3} maxLength={200} defaultValue={chosen[0].problem} /></label>
      <label><span className="label">Where are you now?</span><select name="stage" className="input" defaultValue={a.niche === "business" ? "customers" : "idea"}>{STAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy || !ready}>Start</Button><Button type="button" onClick={() => setGo(false)}>Back</Button></div><ErrorText error={error} /></Form></div>;
  const toggle = (id: string) => setMine((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id].slice(-2)));
  return <div className="py-4 sm:py-8" inert={!ready}><h1 ref={title} tabIndex={-1} className={h1}>Three ways to start</h1><p className="mt-2 max-w-2xl text-muted">Choose one, or two to combine. Times and costs are estimates, and nobody can promise what you will earn.</p>
    <ul className="mt-6 grid gap-x-8 lg:grid-cols-3">{show.map((o) => <OptionRow key={o.id} o={o} nth={mine.indexOf(o.id)} toggle={() => toggle(o.id)} />)}</ul>
    <div className="mt-6 flex flex-wrap items-center gap-2"><Button variant="primary" disabled={!mine.length} onClick={() => setGo(true)}>{mine.length === 2 ? "Combine these two" : "Start with this"}</Button>{pages > 1 && <Button onClick={() => { setRound(round + 1); setMine([]); }}>Show other ideas</Button>}<Button onClick={() => setAt(0)}>Change my answers</Button>{keep}</div><ErrorText error={error} /><Before list={before} tz={tz} /></div>;
}
function OptionRow({ o, nth, toggle }: { o: Option; nth: number; toggle: () => void }) {
  const line = (k: string, v: string) => <div><dt className="text-sm text-muted">{k}</dt><dd>{v}</dd></div>;
  return <li className={cn("border-t-2 py-5", nth >= 0 ? "border-ember" : "border-line")}><label className="flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1.5 size-5 shrink-0" checked={nth >= 0} onChange={toggle} /><span className="text-xl font-semibold leading-snug tracking-tight">{o.title}</span></label><p className="mt-2 text-muted">{o.why.join(" ")}</p>
    <dl className="mt-4 grid gap-3">{line("First test", o.test)}{line("Time and cost", `${o.time}. ${o.cost}`)}{line("Not certain", o.unsure)}</dl>
    <details className="mt-3"><summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium text-ember">More about this<span className="sr-only">: {o.title}</span></summary><dl className="grid gap-3">{line("For", o.customer)}{line("Their problem", o.problem)}{line("Smallest useful offer", o.offer)}{line("What you will learn", o.gap)}{line("How it may earn", o.earns)}</dl></details></li>;
}
