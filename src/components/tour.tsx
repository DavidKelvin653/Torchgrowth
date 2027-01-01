"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Check, Pointer, X } from "lucide-react";
import { LESSONS, isOn, lessonOf, pick, type Find } from "@/lib/lessons";
import { atLeast, type Role } from "@/lib/roles";
import { Button } from "./ui";
import { useApi, useReady } from "./client";

const START = "torch:lesson", KEPT = "torch:lesson";
export const startLesson = (id: string) => window.dispatchEvent(new CustomEvent(START, { detail: id }));
export const startTour = () => startLesson("offer");
export function ShowMe({ id, children, variant }: { id: string; children: React.ReactNode; variant?: "primary" | "secondary" }) {
  return <Button type="button" variant={variant} inert={!useReady()} onClick={() => startLesson(id)}><Pointer size={18} aria-hidden /> {children}</Button>;
}

const words = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim(), same = (t: string, w: string | RegExp) => (typeof w === "string" ? t === w : w.test(t));
/** Finds the thing on the page by the words a person reads, so a lesson and the page cannot drift apart unseen. */
function seek(f: Find): HTMLElement | null {
  const all = <T extends HTMLElement>(s: string) => [...document.querySelectorAll<T>(s)].filter((e) => e.getClientRects().length > 0);
  if (f.kind !== "field") return all(f.kind === "button" ? "main a, main button, main summary" : "main h1, main h2, main h3").find((e) => same(words(e.textContent), f.text)) ?? null;
  const own = (l: HTMLLabelElement) => words([...l.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(""));
  return (all<HTMLLabelElement>("main label").find((l) => same(own(l), f.text))?.control as HTMLElement | null) ?? all("main input, main select, main textarea").find((e) => same(e.getAttribute("aria-label") ?? "", f.text)) ?? null;
}

type Box = { top: number; left: number; width: number; height: number };
type Now = { n: number | null; box: Box | null; lost: boolean; low: boolean };
const NOTHING: Now = { n: null, box: null, lost: false, low: false };

/** Guided lessons. The dim layer lets every tap through, so nobody is ever trapped, and closing is always one tap or Escape. */
export function Tour({ offer, done, role }: { offer: boolean; done: string[]; role: Role }) {
  const api = useApi(), router = useRouter(), path = usePathname();
  const [run, setRun] = useState<{ id: string; at: number } | null>(offer ? { id: "offer", at: 0 } : null), [now, setNow] = useState<Now>(NOTHING), [learned, setLearned] = useState(done), [won, setWon] = useState<string | null>(null);
  const lesson = lessonOf(run?.id), at = run?.at ?? 0, since = useRef(0), shown = useRef<HTMLElement | null>(null), first = useRef(0);

  const keep = useCallback((r: { id: string; at: number } | null) => { since.current = Date.now(); shown.current = null; setNow(NOTHING); setRun(r); try { if (r && r.id !== "offer") sessionStorage.setItem(KEPT, JSON.stringify(r)); else sessionStorage.removeItem(KEPT); } catch { /* private window */ } }, []);
  const end = useCallback(() => { setWon(null); if (run?.id === "offer" || run?.id === "overview") void api("/api/prefs", { body: { tourDone: true }, keepalive: true }).catch(() => undefined); keep(null); }, [api, keep, run?.id]);
  const begin = useCallback((id: string) => { const l = lessonOf(id); setWon(null); if (!l) return keep(id === "offer" ? { id, at: 0 } : null); keep({ id, at: 0 }); router.push(l.href); }, [keep, router]);
  const next = useCallback((from: number) => {
    if (!lesson) return; const to = Math.max(at, from + 1);
    if (to < lesson.steps.length) { keep({ id: lesson.id, at: to }); const p = lesson.steps[to]!; if (!p.find && !isOn(path, p.on)) router.push(p.on); return; }
    keep(null); setWon(lesson.id); setLearned((l) => [...new Set([...l, lesson.id])]); void api("/api/prefs", { body: { lessonDone: lesson.id, ...(lesson.id === "overview" ? { tourDone: true } : {}) }, keepalive: true }).then(() => router.refresh(), () => undefined);
  }, [api, at, keep, lesson, path, router]);

  // A reload keeps the place.
  useEffect(() => { try { const k = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as { id: string; at: number } | null, l = lessonOf(k?.id); if (k && l && l.steps[k.at]) { since.current = Date.now(); setRun({ id: k.id, at: k.at }); } } catch { /* nothing kept */ } }, []);
  useEffect(() => { const on = (e: Event) => begin(String((e as CustomEvent).detail)); window.addEventListener(START, on); return () => window.removeEventListener(START, on); }, [begin]);
  useEffect(() => { if (!run && !won) return; const on = (e: KeyboardEvent) => { if (e.key === "Escape") end(); }; window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on); }, [end, run, won]);
  useEffect(() => { since.current = Date.now(); }, [path]);

  useEffect(() => {
    if (!lesson) return;
    const see = () => {
      const there = (n: number) => { const s = lesson.steps[n]!; return isOn(window.location.pathname, s.on) && (!s.find || seek(s.find) !== null); };
      const age = Date.now() - since.current, n = pick(lesson.steps, at, there, age > 2500);
      if (n === null) { shown.current = null; return setNow((w) => (w.n === null && w.lost === age > 5000 ? w : { ...NOTHING, lost: age > 5000 })); }
      if (n > at) return keep({ id: lesson.id, at: n });
      const f = lesson.steps[n]!.find, el = f ? seek(f) : null;
      if (el !== shown.current) first.current = Date.now();
      // Brought into view once, and again while the page still settles. Later the person scrolls as they like.
      const spot = el?.getBoundingClientRect(); if (el && spot && (el !== shown.current || (Date.now() - first.current < 2500 && (spot.top < 70 || spot.bottom > window.innerHeight - 90)))) el.scrollIntoView({ block: "center", behavior: "instant" });
      shown.current = el;
      // A field is lit with its name, so the words stay readable.
      const lit = f?.kind === "field" ? (el?.closest("label") ?? el) : el, r = lit?.getBoundingClientRect(), box = r ? { top: Math.round(r.top) - 6, left: Math.round(r.left) - 6, width: Math.round(r.width) + 12, height: Math.round(r.height) + 12 } : null, low = r ? r.top + r.height / 2 > window.innerHeight / 2 : false;
      setNow((w) => (w.n === n && !w.lost && w.low === low && JSON.stringify(w.box) === JSON.stringify(box) ? w : { n, box, lost: false, low }));
    };
    see(); const t = setInterval(see, 150); window.addEventListener("scroll", see, { passive: true }); window.addEventListener("resize", see);
    return () => { clearInterval(t); window.removeEventListener("scroll", see); window.removeEventListener("resize", see); };
  }, [at, keep, lesson]);

  // The person's own tap or typing moves the lesson on.
  useEffect(() => {
    const n = now.n, s = n === null ? null : lesson?.steps[n]; if (!s || n === null) return;
    const on = (e: Event) => { const el = shown.current; if (el && e.target instanceof Node && el.contains(e.target)) next(n); }, typed = (e: Event) => { if (e.target === shown.current && (e.target as HTMLInputElement).value.trim()) next(n); };
    // Wait until the page has handled the tap: its own handler must find the button still there.
    const later = (e: Event) => setTimeout(() => on(e), 0);
    if (s.do === "tap") document.addEventListener("click", later, true); if (s.do === "fill") document.addEventListener("change", typed, true);
    return () => { document.removeEventListener("click", later, true); document.removeEventListener("change", typed, true); };
  }, [lesson, next, now.n]);

  const mine = LESSONS.filter((l) => atLeast(role, l.need)), quiet = (e: React.PointerEvent) => e.preventDefault(); // keeps the cursor in the field
  const place = "fixed inset-x-3 z-50 md:inset-x-auto md:w-[360px]", low = "bottom-[calc(76px+env(safe-area-inset-bottom))] md:bottom-5 md:right-5";
  const shell = (label: string, title: string, text: string, buttons: React.ReactNode, where = low, style?: React.CSSProperties) => <section aria-label="Walkthrough" style={style} className={`card ${place} ${where} !bg-elevated p-4 shadow-2xl`}>
    <div className="flex items-start gap-3"><div className="min-w-0 flex-1" aria-live="polite"><p className="text-xs text-muted">{label}</p><h2 className="mt-0.5 font-semibold">{title}</h2><p className="mt-1 text-sm text-muted">{text}</p></div><button aria-label="Close walkthrough" onClick={end} className="-m-2 grid size-11 shrink-0 place-items-center text-muted hover:text-fg"><X size={18} /></button></div>
    <div className="mt-3 flex flex-wrap items-center gap-2" onPointerDown={quiet}>{buttons}</div></section>;

  if (won) { const l = lessonOf(won)!, left = mine.filter((x) => x.id !== won && !learned.includes(x.id))[0], n = mine.filter((x) => learned.includes(x.id)).length; return shell(`${n} of ${mine.length} lessons done`, `Done: ${l.title}`, l.end, <><span className="grid size-9 place-items-center rounded-full bg-ok/15 text-ok"><Check size={18} aria-hidden /></span>{left ? <Button size="sm" variant="primary" onClick={() => begin(left.id)}>Next: {left.title}</Button> : null}<Button size="sm" variant="ghost" onClick={end}>Close</Button></>); }
  if (run?.id === "offer") return shell("Two minutes", "New here? Take the walkthrough", lessonOf("overview")!.about, <Button size="sm" variant="primary" onClick={() => begin("overview")}>Start</Button>);
  if (!lesson) return null;
  const last = lesson.steps.length - 1;
  if (now.n === null) return now.lost ? shell(lesson.title, "This step is not on the page", "It may already be done, or something is missing for it. You can go on or begin again.", <>{at < last && <Button size="sm" variant="primary" onClick={() => next(at)}>Skip this step</Button>}<Button size="sm" variant="ghost" onClick={() => begin(lesson.id)}>Begin again</Button></>) : null;
  const n = now.n, s = lesson.steps[n]!, b = now.box, count = `Step ${n + 1} of ${lesson.steps.length}`;
  if (!b) return shell(count, s.title, s.text, <><Button size="sm" variant="primary" onClick={() => next(n)}>{n === last ? "Finish" : "Next"}</Button>{n > 0 && <Button size="sm" variant="ghost" onClick={() => { keep({ id: lesson.id, at: n - 1 }); router.push(lesson.steps[n - 1]!.on); }}>Back</Button>}</>);
  const vh = window.innerHeight, wide = window.innerWidth >= 768, beside: React.CSSProperties = { ...(now.low ? { bottom: Math.min(Math.max(vh - b.top + 14, 12), vh - 190) } : { top: Math.min(Math.max(b.top + b.height + 14, 12), vh - 190) }), ...(wide ? { left: Math.max(12, Math.min(b.left, window.innerWidth - 372)) } : {}) };
  return <><div aria-hidden className="lesson-light pointer-events-none fixed z-[45] rounded-[14px]" style={b} />
    {s.do === "tap" && <Pointer aria-hidden size={34} className="lesson-hand pointer-events-none fixed z-[46] fill-ember text-white" style={{ top: b.top + b.height - 20, left: b.left + Math.min(b.width / 2, 120) }} />}
    {shell(count, s.title, s.text, s.do === "tap" ? <span className="text-sm font-medium text-ember">Tap the lit button</span> : <Button size="sm" variant="primary" onClick={() => next(n)}>{n === last ? "Finish" : "Next"}</Button>, "", beside)}</>;
}
