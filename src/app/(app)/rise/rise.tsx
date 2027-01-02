"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Volume2, VolumeX } from "lucide-react";
import { Button, cn, fmtDate } from "@/components/ui";
import { ErrorText, Form, useAction, useApi, useApp, useReady } from "@/components/client";
import { readDraft, saveDraft } from "@/lib/phone";
import type { Brief, Focus, Point } from "@/rise/brief";
import type { Occurrence, Routine, riseView } from "@/rise/routine";
import type { Entry } from "@/rise/say";
import { understand } from "@/rise/talk";
import type { Coach, Reply } from "@/rise/coach";
import { MyList, Privacy } from "./coach";
import { Evening } from "./evening";
import { Setup } from "./setup";
import { canListen, micAllowedHere, tone, useVoice } from "./voice";

type View = Awaited<ReturnType<typeof riseView>>;
export type Props = { brief: Brief; view: View; focus: Focus | null; notes: Entry[]; coach: Coach; came: Occurrence | null; brands: Record<string, string>; tz: string; canWrite: boolean; /** The page was opened again to be allowed the microphone. */ talk: boolean };
type Line = { who: "you" | "torch"; text: string };
export const STAGE = { morning: "Morning briefing", checkin: "Check-in", evening: "Evening check-in", reminder: "Reminder" };
const H2 = "text-xl font-semibold";

export function Rise(p: Props) {
  const ready = useReady(), router = useRouter(), { user, workspaceId } = useApp(), api = useApi(), { run, busy, error } = useAction(), r = p.view.routine;
  const [topic, setTopic] = useState<Point["topic"] | null>(p.brief.points[0]?.topic ?? null), [seen, setSeen] = useState<string[]>(topic ? [topic] : []), [minutes, setMinutes] = useState<number | null>(null), [pending, setPending] = useState<Reply["pending"]>(null), [options, setOptions] = useState<string[]>([]), [lines, setLines] = useState<Line[]>(p.coach.turns.slice(-12).map((t) => ({ who: t.who, text: t.text }))), [kept, setKept] = useState<Reply["kept"] | null>(null);
  const [text, setText] = useState(""), [note, setNote] = useState<string | null>(p.talk ? "Press Talk to begin." : null), [over, setOver] = useState(true), [muted, setMuted] = useState(!r?.speak), [rate, setRate] = useState(r?.rate ?? 1), [ask, setAsk] = useState(false), [came, setCame] = useState(p.came), [ringing, setRinging] = useState<Occurrence | null>(p.came?.status === "sent" ? p.came : null), [evening, setEvening] = useState(p.came?.kind === "evening"), stopTone = useRef<() => void>(() => undefined), last = useRef("");
  const point = p.brief.points.find((x) => x.topic === topic) ?? null, hello = [p.brief.hello, point ? point.say : "", p.brief.note && !point ? p.brief.note : ""].filter(Boolean).join(" ");

  const voice = useVoice({ lang: r?.lang ?? "en-NG", rate, volume: r?.volume ?? 60, voice: r?.voice ?? null, muted, over, onNote: setNote, onHeard: (t, sure) => { if (sure) return void send(t); setText(t); voice.stop(); setNote("I am not sure I heard that right. Check the words, then press Send."); } });
  const answer = (say: string, aloud = true) => { last.current = say; setLines((l) => [...l, { who: "torch" as const, text: say }].slice(-12)); if (aloud) voice.speak(say); };
  async function send(t: string) {
    const said = t.trim(); if (!said) return; setNote(null); setText(""); setOptions([]); setLines((l) => [...l, { who: "you" as const, text: said }].slice(-12));
    // These only change the sound on this phone, so they also work without a connection.
    const h = understand(said).do;
    if (h === "stop") { voice.stop(); setPending(null); return answer("Done. I have stopped listening.", false); } if (h === "mute") { setMuted(true); voice.stop(); return answer("I am quiet now. You can still type.", false); }
    if (h === "again") return answer(last.current || hello); if (h === "slower" || h === "faster") { const n = Math.min(1.5, Math.max(0.5, Math.round((rate + (h === "slower" ? -0.2 : 0.2)) * 10) / 10)); setRate(n); setTimeout(() => voice.speak(last.current || hello), 0); return; }
    if (h === "snooze") { if (ringing) return void snooze(); return answer("Nothing is ringing now."); }
    const a = await run(() => api<Reply>("/api/rise", { body: { op: "talk", text: said, topic, seen, minutes, pending, occurrence: came?.kind === "morning" ? came.id : null } }), { refresh: false });
    if (!a) return voice.stop(); setPending(a.pending ?? null); setOptions(a.options ?? []); setKept(a.kept ?? null); if (a.kept) router.refresh(); /* the lists below show it at once; the conversation stays */ if (a.topic) { setTopic(a.topic as Point["topic"]); setSeen((s) => [...new Set([...s, a.topic!])]); } if (a.minutes) setMinutes(a.minutes); if (a.stop) voice.stop(); answer(a.say, !a.stop);
  }
  const agreed = `${user}:rise-mic`, overKey = `${user}:rise-over`; useEffect(() => { queueMicrotask(() => setOver(readDraft<boolean>(overKey) ?? true)); }, [overKey]);
  const quiet = useCallback(() => { stopTone.current(); stopTone.current = () => undefined; }, []);
  useEffect(() => quiet, [quiet]);
  const end = (op: "dismiss" | "done") => { quiet(); voice.stop(); const o = ringing; setRinging(null); if (o) void run(() => api("/api/rise", { body: { op, id: o.id } }), { refresh: false }); };
  const open = (aloud: boolean) => { const o = ringing; end("done"); setCame(o); if (o?.kind === "evening") setEvening(true); if (o?.kind !== "reminder") void begin(o?.kind ?? null, aloud); };
  /** Torch speaks first. With sound it listens afterwards, as soon as the person has allowed the microphone. */
  const begin = async (kind: Occurrence["kind"] | null, aloud: boolean) => {
    const a = await run(() => api<Reply>("/api/rise", { body: { op: "open", kind } }), { refresh: false }); if (!a) return; setPending(a.pending ?? null); setOptions(a.options ?? []); if (a.topic) { setTopic(a.topic as Point["topic"]); setSeen((s) => [...new Set([...s, a.topic!])]); }
    if (!aloud) return answer(a.say, Boolean(r?.speak)); setMuted(false); last.current = a.say; setLines((l) => [...l, { who: "torch" as const, text: a.say }].slice(-12)); if (canListen() && readDraft<boolean>(agreed) && micAllowedHere()) return voice.begin(a.say); voice.speak(a.say, true); if (!canListen()) setNote("This browser cannot listen. You can type your answer."); else setAsk(true);
  };
  const snooze = async () => { quiet(); voice.stop(); const o = ringing, a = o && (await run(() => api<{ at: string | null }>("/api/rise", { body: { op: "snooze", id: o.id } }))); if (a?.at) { setRinging(null); setNote(`Snoozed until ${fmtDate(a.at, zone).split(", ").pop()}.`); } };
  const zone = r?.timezone ?? p.tz;

  // While this page is open it rings by itself, also without a connection.
  const next = p.view.next, volume = r?.volume ?? 60;
  useEffect(() => {
    const done = new Set<string>(), look = async () => {
      const o = next.find((x) => !done.has(x.id) && Date.parse(x.at) <= Date.now() && Date.parse(x.at) > Date.now() - 20 * 60_000); if (!o) return; done.add(o.id);
      const a = await api<{ ring: boolean }>("/api/rise", { body: { op: "rang", id: o.id } }).catch(() => ({ ring: true })); setRinging({ ...o, status: "sent" }); if (!a.ring) return;
      quiet(); const t = await tone(volume); stopTone.current = t.stop; if (!t.played) setNote("It is time, but this browser does not allow sound before you touch the page.");
    };
    const t = setInterval(() => void look(), 1000); return () => clearInterval(t);
  }, [next, api, quiet, volume]);
  // Travel: only a routine that follows the phone is moved.
  const [here, setHere] = useState<string | null>(null), follow = r?.travel === "follow", home = r?.timezone;
  useEffect(() => { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; queueMicrotask(() => setHere(z || null)); if (follow && z && z !== home) void run(() => api("/api/rise", { body: { op: "zone", zone: z } })); }, [follow, home, api, run]);

  const talk = () => { setNote(null); if (!canListen()) return setNote("This browser cannot listen. You can type below, or use Chrome on your phone."); if (!readDraft<boolean>(agreed)) return setAsk(true); if (!micAllowedHere()) { window.location.assign("/rise?talk=1"); return; } if (lines.length) voice.start(); else void begin(null, true); };
  const agree = () => { saveDraft(agreed, true); setAsk(false); if (!micAllowedHere()) { window.location.assign("/rise?talk=1"); return; } voice.start(); };
  const stale = p.view.recent.filter((o) => o.status === "missed" && o.id !== came?.id), another = r && r.workspaceId !== workspaceId ? p.brands[r.workspaceId] : null;

  if (ringing) return <section aria-label={STAGE[ringing.kind]} inert={!ready} className="mx-auto grid max-w-md justify-items-center gap-3 py-16 text-center">
    <p className="text-sm text-muted">{STAGE[ringing.kind]}</p><h1 className="text-6xl font-semibold tabular-nums tracking-tight">{fmtDate(ringing.at, zone).split(", ").pop()}</h1><p className="text-muted">{ringing.kind === "morning" ? "Your coach is ready to talk." : ringing.kind === "reminder" ? "You asked for a reminder." : "Ready for a short check-in?"}</p>
    <Button variant="primary" className="mt-4 w-full" onClick={() => open(ringing.kind !== "reminder")}>{ringing.kind === "reminder" ? "Show it" : <><Mic size={18} aria-hidden />Start talking</>}</Button>{ringing.kind !== "reminder" && <Button className="w-full" onClick={() => open(false)}>Answer in writing</Button>}{ringing.snoozes < 3 && <Button className="w-full" disabled={busy} onClick={() => void snooze()}>Snooze {r?.snooze ?? 10} minutes</Button>}<Button variant="ghost" className="w-full" onClick={() => end("dismiss")}>Turn off</Button><ErrorText error={error} /></section>;

  return <div inert={!ready} className="mx-auto max-w-3xl">
    {came?.kind === "reminder" && came.text && <p className="mb-6 border-l-2 border-ember pl-4"><span className="block text-sm text-muted">Your reminder</span><span className="text-lg font-medium">{came.text}</span></p>}
    {stale.length > 0 && <p className="mb-6 border-l-2 border-line pl-4 text-sm text-muted">{stale.map((o) => o.text ?? STAGE[o.kind]).join(", ")}: the time passed while Torch could not reach you, so nothing rang. Here it is without the noise.</p>}
    <section aria-label="Talk to TorchRise"><p className="text-sm text-muted">TorchRise · {fmtDate(p.brief.at, p.tz)}</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">{p.brief.hello}</h1><p className="mt-2 text-muted">{lines.length ? "We can go on where we stopped, by voice or in writing." : "Talk or type. I know what you planned, and what your business recorded."}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {voice.talk === "off" ? <Button variant="primary" onClick={talk}><Mic size={18} aria-hidden />Talk</Button> : <Button variant="danger" onClick={voice.stop}><MicOff size={18} aria-hidden />Stop</Button>}
        {voice.talk === "speaking" && <Button onClick={() => voice.start()}>Interrupt</Button>}
        <Button variant="ghost" onClick={() => voice.speak(last.current || hello, true)}><Volume2 size={18} aria-hidden />Hear it</Button><Button variant="ghost" aria-pressed={muted} onClick={() => { setMuted(!muted); if (!muted) voice.stop(); }}><VolumeX size={18} aria-hidden />{muted ? "Answers are silent" : "Answers are spoken"}</Button></div>
      <p role="status" className={cn("mt-2 min-h-6 text-sm", voice.talk === "listening" ? "font-medium text-bad" : "text-muted")}>{voice.talk === "listening" ? `Microphone on. ${voice.partial || "Listening…"}` : voice.talk === "thinking" ? "Microphone off. One moment…" : voice.talk === "speaking" ? over && canListen() && readDraft<boolean>(agreed) ? "Speaking. Just start talking to interrupt." : "Speaking…" : note ?? ""}</p>
      {ask && <div className="mt-2 rounded-[14px] border border-line p-4"><p className="font-medium">Turn on the microphone?</p><p className="mt-1 text-sm text-muted">It listens only after you start to talk, also while Torch speaks so that you can interrupt, and stops when you press Stop, leave this page or say nothing. Torch keeps no sound. Your browser turns speech into words, and some browsers, such as Chrome, send the sound to their maker for that. Typing does the same without any of it.</p><div className="mt-3 flex flex-wrap gap-2"><Button variant="primary" onClick={agree}>Yes, turn it on</Button><Button onClick={() => setAsk(false)}>I will type</Button></div></div>}
      {lines.length > 0 && <ol aria-label="Conversation" className="mt-3 grid gap-3">{lines.map((l, i) => <li key={i} className={l.who === "you" ? "justify-self-end rounded-[14px] bg-elevated px-4 py-2" : "max-w-prose"}><span className="sr-only">{l.who === "you" ? "You: " : "TorchRise: "}</span>{l.text}</li>)}</ol>}
      {kept && <a className="mt-2 inline-block text-sm font-medium text-ember" href={kept.href}>See {kept.label.toLowerCase()}</a>}
      {options.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{options.map((o) => <Button key={o} size="sm" onClick={() => void send(o)}>{o}</Button>)}</div>}
      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}><label className="min-w-0 flex-1"><span className="sr-only">Say it in writing</span><input className="input" maxLength={1000} placeholder="Or type: I will call two customers today" value={text} onChange={(e) => setText(e.target.value)} /></label><Button disabled={busy || !text.trim()}>Send</Button></form>
      <div className="mt-2 flex flex-wrap gap-x-5">{canListen() && ready && <label className="flex min-h-9 items-center gap-2 text-sm text-muted"><input type="checkbox" className="size-4 accent-ember" checked={over} onChange={(e) => { setOver(e.target.checked); saveDraft(overKey, e.target.checked); }} />I can interrupt by talking</label>}{lines.length > 0 && <button type="button" className="min-h-9 text-sm text-muted" onClick={() => { setLines([]); setKept(null); setPending(null); setOptions([]); void run(() => api("/api/rise", { body: { op: "turns.forget" } })); }}>Delete this conversation</button>}</div><ErrorText error={error} />
    </section>

    <section aria-label="Briefing" className="mt-10 border-t border-line pt-6"><h2 className={H2}>Your briefing</h2>
      {p.brief.note && <p className="mt-2 text-muted">{p.brief.note}</p>}
      {point ? <><p className="mt-4 whitespace-pre-line text-balance text-xl leading-relaxed">{point.say}</p><p className="mt-2 text-sm text-muted">From {point.source.charAt(0).toLowerCase() + point.source.slice(1)}{point.period ? `, ${point.period}` : ""}{point.asOf ? `. Last changed ${fmtDate(point.asOf, p.tz)}` : ""}.{point.old ? " This is old." : ""}</p>
        <div className="mt-5 flex flex-wrap gap-2"><Button variant="primary" asChild><Link href={point.href}>{minutes && minutes <= 15 ? "Do the small version" : "Open it"}</Link></Button><Button onClick={() => void send("Why?")} disabled={busy}>Why?</Button><Button onClick={() => void send("What else?")} disabled={busy}>Something else</Button><Button onClick={() => void send("I only have ten minutes")} disabled={busy}>I have 10 minutes</Button></div></>
        : <div className="mt-5"><Button variant="primary" asChild><Link href="/path">Find a direction</Link></Button></div>}
    </section>
    <MyList tasks={p.coach.tasks} tz={zone} />
    <Evening key={p.focus ? JSON.stringify(p.focus) : "none"} focus={p.focus} occurrence={came?.kind === "evening" ? came.id : null} open={evening} setOpen={setEvening} canWrite={p.canWrite} next={p.view.next.find((o) => o.kind === "morning") ?? null} zone={zone} />
    <section id="next" aria-label="Next" className="mt-10 scroll-mt-24 border-t border-line pt-6"><h2 className={H2}>Next</h2>
      {another && <p className="mt-1 text-sm text-muted">Your mornings are about {another}. Saving your routine here makes them about {p.brands[workspaceId!]}.</p>}
      {here && r && !follow && here !== r.timezone && <p className="mt-1 text-sm text-warn">Your phone is on {here.replace(/_/g, " ")} time. Your alarm stays on {r.timezone.replace(/_/g, " ")} time.</p>}
      {p.view.next.length ? <ul className="mt-2 divide-y divide-line">{p.view.next.map((o) => <NextRow key={o.id} o={o} zone={zone} />)}</ul> : <p className="mt-1 text-muted">{r && !r.active ? "Your routine is paused. Nothing will wake you." : "Nothing is planned."}</p>}</section>
    <Setup routine={r} device={p.view.device} tz={here ?? p.tz} ring={async (v) => { quiet(); const t = await tone(v, 4); stopTone.current = t.stop; return t.played; }} hear={(rt) => hearTest(rt)} />
    <Privacy coach={p.coach} />
    <Notes notes={p.notes} tz={p.tz} />
  </div>;
}
function hearTest(r: Pick<Routine, "voice" | "lang" | "rate" | "volume">) { if (!("speechSynthesis" in window)) return false; window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance("Good morning. This is how I sound."), v = window.speechSynthesis.getVoices().find((x) => x.name === r.voice); u.lang = r.lang; u.rate = r.rate; u.volume = r.volume / 100; if (v) u.voice = v; window.speechSynthesis.speak(u); return true; }

function NextRow({ o, zone }: { o: Occurrence; zone: string }) {
  const api = useApi(), { run, busy, error } = useAction(), op = (name: string, b: object = {}) => void run(() => api("/api/rise", { body: { op: name, id: o.id, ...b } }));
  return <li className="py-3"><div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><span className="min-w-0"><b className="font-medium">{fmtDate(o.at, zone)}</b><span className="block break-words text-sm text-muted">{o.text ?? STAGE[o.kind]}{o.status === "snoozed" ? ", snoozed" : ""}</span></span>
    <span className="flex flex-wrap gap-2">{o.kind === "morning" && o.status === "planned" && <><Button size="sm" disabled={busy} onClick={() => op("shift", { minutes: -30 })}>30 min earlier</Button><Button size="sm" disabled={busy} onClick={() => op("shift", { minutes: 30 })}>30 min later</Button></>}<Button size="sm" variant="ghost" disabled={busy} onClick={() => op("skip")}>{o.kind === "reminder" ? "Remove" : "Skip this one"}</Button></span></div><ErrorText error={error} /></li>;
}
function Notes({ notes, tz }: { notes: Entry[]; tz: string }) {
  const api = useApi(), { run, busy, error } = useAction(), [edit, setEdit] = useState<string | null>(null); if (!notes.length) return null;
  return <section id="notes" aria-label="Your drafts and notes" className="mt-10 scroll-mt-24 border-t border-line pt-6"><h2 className={H2}>Your drafts and notes</h2><p className="mt-1 text-sm text-muted">Only you see these. Nothing here was sent or published.</p><ul className="mt-2 divide-y divide-line">{notes.map((e) => <li key={e.id} className="py-3"><p className="text-sm text-muted">{e.kind === "draft" ? "Draft" : e.about ? `Evening, ${e.about}` : "Evening"} · {fmtDate(e.at, tz)}</p>
    {edit === e.id ? <Form className="mt-2 grid gap-2" onSubmit={async (ev) => { ev.preventDefault(); const t = String(new FormData(ev.currentTarget).get("text") ?? ""); if (await run(() => api("/api/rise", { body: { op: "note.save", id: e.id, text: t } }))) setEdit(null); }}><textarea name="text" aria-label="Text" className="input min-h-28" maxLength={4000} defaultValue={e.text} /><div className="flex gap-2"><Button size="sm" disabled={busy}>Save</Button><Button size="sm" type="button" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button></div></Form>
      : <><p className="mt-1 whitespace-pre-line break-words">{e.text}</p><div className="mt-1 flex flex-wrap gap-4 text-sm"><button type="button" className="min-h-9 text-ember" onClick={() => void navigator.clipboard.writeText(e.text).catch(() => undefined)}>Copy</button><button type="button" className="min-h-9 text-ember" onClick={() => setEdit(e.id)}>Edit</button><button type="button" disabled={busy} className="min-h-9 text-muted" onClick={() => void run(() => api("/api/rise", { body: { op: "note.remove", id: e.id } }))}>Delete</button></div></>}</li>)}</ul><ErrorText error={error} /></section>;
}
