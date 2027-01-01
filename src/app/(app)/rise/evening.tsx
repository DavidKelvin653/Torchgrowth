"use client";
import { useState } from "react";
import { Button, fmtDate } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import type { Focus } from "@/rise/brief";
import type { Occurrence } from "@/rise/routine";

const HOW = [["done", "I did it"], ["part", "A part of it"], ["stuck", "I got stuck"], ["rest", "Not today"]] as const;
type How = (typeof HOW)[number][0];
/** One question, one tap and a line if the person likes. It never counts missed days. */
export function Evening({ focus, occurrence, open, setOpen, canWrite, next, zone }: { focus: Focus | null; occurrence: string | null; open: boolean; setOpen: (v: boolean) => void; canWrite: boolean; next: Occurrence | null; zone: string }) {
  const api = useApi(), { run, busy, error } = useAction(), [how, setHow] = useState<How | null>(null), [text, setText] = useState(""), [out, setOut] = useState<{ say: string; tomorrow: string | null } | null>(null), f = canWrite ? focus : null;
  const save = async (h: How) => { const r = await run(() => api<{ say: string; tomorrow: string | null }>("/api/rise", { body: { op: "evening", how: h, text: h === "rest" ? "" : text, focus: f, occurrence } }), { refresh: false }); if (r) setOut(r); };
  const shift = (minutes: number | null) => void run(() => api("/api/rise", { body: minutes === null ? { op: "skip", id: next!.id } : { op: "shift", id: next!.id, minutes } }));
  return <section aria-label="Evening check-in" className="mt-10 border-t border-line pt-6"><h2 className="text-xl font-semibold">Evening check-in</h2>
    {out ? <div role="status" className="mt-2"><p>{out.say}</p>{out.tomorrow && <p className="mt-3 border-l-2 border-ember pl-4"><span className="block text-sm text-muted">For tomorrow</span>{out.tomorrow}</p>}
        {next && next.status === "planned" && <div className="mt-4"><p className="text-sm text-muted">Next alarm: {fmtDate(next.at, zone)}</p><div className="mt-2 flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => shift(30)}>30 min later</Button><Button size="sm" disabled={busy} onClick={() => shift(null)}>Skip it</Button></div></div>}<Button className="mt-4" variant="ghost" onClick={() => { setOut(null); setHow(null); setText(""); setOpen(false); void run(async () => undefined); }}>Close</Button></div>
      : !open ? <Button className="mt-3" onClick={() => setOpen(true)}>How did today go?</Button>
        : <div className="mt-2"><p>{f ? <>How did it go with <b className="font-medium">“{f.name}”</b>?</> : "How did today go?"}</p><div className="mt-3 flex flex-wrap gap-2">{HOW.map(([id, label]) => <Button key={id} aria-pressed={how === id} variant={how === id ? "primary" : undefined} disabled={busy} onClick={() => (id === "rest" ? void save(id) : setHow(id))}>{label}</Button>)}</div>
            {how && how !== "rest" && <Form className="mt-4 grid gap-3" onSubmit={(e) => { e.preventDefault(); void save(how); }}><label><span className="label">{how === "stuck" ? "What is in the way? (you can leave this empty)" : how === "done" ? "What did you do? One line is enough" : "What is still open? (you can leave this empty)"}</span><textarea className="input min-h-20" maxLength={2000} required={how === "done" && f?.kind === "step"} value={text} onChange={(e) => setText(e.target.value)} /></label><div><Button variant="primary" disabled={busy}>Save</Button></div></Form>}</div>}
    <ErrorText error={error} /></section>;
}
