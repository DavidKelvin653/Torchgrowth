"use client";
import { useEffect, useState } from "react";
import { Mic, Square } from "lucide-react";
import { Button, cn } from "@/components/ui";
import { ErrorText, useApp } from "@/components/client";
import { readDraft, saveDraft } from "@/lib/phone";
import { isClosed, questions, type Feedback } from "@/career/rules";
import type { Practice as Row, View } from "@/career/store";
import { canListen, micAllowedHere, useVoice } from "../rise/voice";
import { dateOf, useCareer } from "./op";

/** One question at a time, written or spoken. The feedback comes from fixed checks on the person's own words; the AI coach is a separate tap. */
export function Practice({ me, job, talk, coach }: { me: View; job: string | null; talk: boolean; coach: "ready" | "no-ai" | "not-owner" }) {
  const c = useCareer(), { user } = useApp(), [jobId, setJob] = useState(job ?? ""), j = me.jobs.find((x) => x.id === jobId) ?? null, list = questions(me.career.role, me.career.role_key, me.items, me.skills, j), [n, setN] = useState(0), qn = list[Math.min(n, list.length - 1)]!, [text, setText] = useState(""), [spoken, setSpoken] = useState(false), [out, setOut] = useState<{ id: string; feedback: Feedback } | null>(null), [ask, setAsk] = useState(false), [note, setNote] = useState<string | null>(null);
  const voice = useVoice({ lang: "en-NG", rate: 1, volume: 80, voice: null, muted: false, over: false, onNote: setNote, onHeard: (t) => { setSpoken(true); setText((x) => `${x}${x && !x.endsWith(" ") ? " " : ""}${t}`); voice.listen(); } }), on = voice.talk === "listening" || voice.talk === "thinking", agreed = `${user}:rise-mic`;
  const open = me.jobs.filter((x) => !isClosed(x, me.today) && !["accepted", "declined", "rejected", "withdrawn"].includes(x.stage)), back = () => window.location.assign(`/career?view=practice&talk=1${jobId ? `&j=${jobId}` : ""}`);
  useEffect(() => { if (talk) queueMicrotask(() => setNote("You can speak now. Tap Speak.")); }, [talk]);
  const start = () => { setNote(null); if (!canListen()) return setNote("This browser cannot listen. Write your answer, or use Chrome on your phone."); if (!readDraft<boolean>(agreed)) return setAsk(true); if (!micAllowedHere()) return back(); voice.start(); };
  const fresh = (k: number) => { voice.stop(); setN(k % list.length); setText(""); setOut(null); setSpoken(false); setNote(null); };
  const check = async () => { voice.stop(); const r = await c.op<{ id: string; feedback: Feedback }>("practice", { jobId: jobId || null, question: qn.text, answer: text, spoken }); if (r) setOut(r); };
  return <><section><h2 className="text-xl font-semibold">Practise an interview</h2>{open.length > 0 && <label className="mt-3 block sm:max-w-sm"><span className="label">For</span><select className="input" value={jobId} onChange={(e) => { setJob(e.target.value); fresh(0); }}><option value="">{me.career.role ?? "Any role"}</option>{open.map((x) => <option key={x.id} value={x.id}>{x.title}{x.org ? `, ${x.org}` : ""}</option>)}</select></label>}
      <p className="mt-6 text-sm text-muted">Question {n + 1} of {list.length}</p><p className="mt-1 text-balance text-2xl font-semibold" aria-live="polite">{qn.text}</p><p className="mt-2 text-muted">{qn.tip}</p>
      {!out ? <><label className="mt-4 block"><span className="label">Your answer</span><textarea className="input min-h-40" maxLength={6000} value={text} onChange={(e) => setText(e.target.value)} /></label>{on && <p role="status" className="mt-2 flex items-center gap-2 font-medium text-ember"><Mic size={18} aria-hidden /> Microphone on{voice.partial && <span className="font-normal text-muted">{voice.partial}</span>}</p>}
          <div className="mt-3 flex flex-wrap gap-2"><Button variant="primary" disabled={c.busy || !text.trim()} onClick={() => void check()}>Check my answer</Button>{on ? <Button onClick={voice.stop}><Square size={16} aria-hidden /> Stop</Button> : <Button onClick={start}><Mic size={16} aria-hidden /> Speak</Button>}<Button variant="ghost" onClick={() => voice.speak(qn.text, true)}>Hear the question</Button><Button variant="ghost" onClick={() => fresh(n + 1)}>Another question</Button></div>
          {ask && <div role="alertdialog" aria-label="Turn on the microphone?" className="mt-4 border-l-2 border-ember pl-4"><p className="font-medium">Turn on the microphone?</p><p className="text-sm text-muted">Your browser turns speech into words. Chrome may send the sound to Google for this. Torch keeps the words, never the sound.</p><div className="mt-3 flex gap-2"><Button variant="primary" onClick={() => { saveDraft(agreed, true); setAsk(false); if (!micAllowedHere()) return back(); voice.start(); }}>Yes, turn it on</Button><Button onClick={() => setAsk(false)}>No, I will type</Button></div></div>}</>
        : <div className="mt-5" role="status"><Notes f={out.feedback} /><Coach id={out.id} me={me} coach={coach} text={null} /><div className="mt-5 flex flex-wrap gap-2"><Button variant="primary" onClick={() => setOut(null)}>Try again</Button><Button onClick={() => fresh(n + 1)}>Next question</Button></div></div>}
      {note && <p role="status" className="mt-3">{note}</p>}<ErrorText error={c.error} /></section>
    {me.practice.length > 0 && <section className="mt-10"><h2 className="text-lg font-semibold">Earlier answers</h2><ul className="mt-2 divide-y divide-line border-y border-line">{me.practice.slice(0, 20).map((p) => <Earlier key={p.id} p={p} me={me} coach={coach} />)}</ul></section>}</>;
}
const Notes = ({ f }: { f: Feedback }) => <><dl className="grid gap-4">{([["This works", f.good], ["Try this next", f.better]] as [string, string[]][]).filter(([, l]) => l.length).map(([k, l]) => <div key={k}><dt className="font-medium">{k}</dt><dd><ul className="mt-1 list-disc space-y-1 pl-5">{l.map((x) => <li key={x}>{x}</li>)}</ul></dd></div>)}</dl><p className="mt-3 text-sm text-muted">Fixed checks on your own words. They cannot tell whether an answer is right, or what one interviewer likes.</p></>;
function Earlier({ p, me, coach }: { p: Row; me: View; coach: "ready" | "no-ai" | "not-owner" }) {
  const c = useCareer(); return <li><details><summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 py-3"><span className="font-medium">{p.question}</span><span className="shrink-0 text-sm text-muted">{dateOf(p.created_at)}</span></summary><div className="pb-4"><p className="mb-4 whitespace-pre-wrap border-l-2 border-line pl-4">{p.answer}</p><Notes f={p.feedback} /><Coach id={p.id} me={me} coach={coach} text={p.coach} /><Button className="mt-3 text-bad" size="sm" variant="ghost" disabled={c.busy} onClick={() => void c.op("practice.remove", { id: p.id })}>Delete this answer</Button></div></details></li>;
}
/** Shown only when it can work here and now. */
function Coach({ id, me, coach, text }: { id: string; me: View; coach: "ready" | "no-ai" | "not-owner"; text: string | null }) {
  const c = useCareer(), [said, setSaid] = useState(text); if (said) return <div className="mt-4 border-l-2 border-ember pl-4"><p className="font-medium">The AI coach says</p><p className="whitespace-pre-wrap">{said}</p><p className="mt-1 text-sm text-muted">Written by an AI model. It can be wrong.</p></div>;
  if (!me.credits.left || coach !== "ready") return null;
  return <div className={cn("mt-4")}><Button disabled={c.busy} onClick={async () => { if (!confirm("Send this question and your answer to the AI model of your business? Email addresses and phone numbers are taken out. It uses 1 coaching credit.")) return; const r = await c.business<{ text: string }>({ op: "coach", id }); if (r) { setSaid(r.text); c.router.refresh(); } }}>{c.busy ? "Reading your answer" : `Ask the AI coach (1 of ${me.credits.left} credits)`}</Button><ErrorText error={c.error} /></div>;
}
