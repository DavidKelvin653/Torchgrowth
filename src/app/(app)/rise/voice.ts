"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** Speaking and listening with what the browser has. Nothing is recorded or kept here, and nothing of it goes through Torch's server except the words that were understood. */
type Result = { isFinal: boolean; 0: { transcript: string; confidence: number } };
type Rec = { lang: string; continuous: boolean; interimResults: boolean; start(): void; abort(): void; onresult: ((e: { results: ArrayLike<Result> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };
const recogniser = () => { const w = window as unknown as Record<string, (new () => Rec) | undefined>; return w.SpeechRecognition ?? w.webkitSpeechRecognition; };
export const canListen = () => typeof window !== "undefined" && Boolean(recogniser()), canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;
/** Only this page may use the microphone. Coming here from another page keeps that page's rule until a reload. */
export const micAllowedHere = () => { const p = (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy; return !p || p.allowsFeature("microphone"); };
const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
/** The words that Torch did not just say itself. Short answers are taken whole when they begin with a word that stops a speaker. */
export function notEcho(heard: string, spoken: string) { const own = new Set(wordsOf(spoken)), w = wordsOf(heard), i = w.findIndex((x) => !own.has(x)); if (i < 0) return ""; const rest = w.slice(i), fresh = rest.filter((x) => !own.has(x)).length; return fresh >= 2 || /^(stop|wait|no)$/.test(rest[0]!) ? (rest.length === 1 ? `${rest[0]} ` : rest.join(" ")) : ""; }
export type Talk = "off" | "listening" | "thinking" | "speaking";

export function useVoice(o: { lang: string; rate: number; volume: number; voice: string | null; muted: boolean; /** Listen while speaking, so that the person can simply start talking. */ over: boolean; onHeard: (text: string, sure: boolean) => void; onNote: (text: string) => void }) {
  const [talk, setTalk] = useState<Talk>("off"), [partial, setPartial] = useState(""), now = useRef(o), on = useRef(false), empty = useRef(0), rec = useRef<Rec | null>(null), turn = useRef(0);
  useEffect(() => { now.current = o; });
  const hush = useCallback(() => { turn.current++; if (canSpeak()) window.speechSynthesis.cancel(); const r = rec.current; rec.current = null; if (r) { r.onend = r.onresult = r.onerror = null; try { r.abort(); } catch { /* already over */ } } setPartial(""); }, []);
  const stop = useCallback(() => { on.current = false; hush(); setTalk("off"); }, [hush]);
  const listen = useCallback(() => {
    const R = recogniser(); if (!R) return; hush(); const mine = turn.current, r = new R(); let said = "", sure = true, wrong = "";
    // Not continuous: the browser ends it at the first natural pause.
    r.lang = now.current.lang; r.continuous = false; r.interimResults = true;
    r.onresult = (e) => { const all = Array.from(e.results); setPartial(all.map((x) => x[0].transcript).join(" ")); const end = all.filter((x) => x.isFinal); if (end.length) { said = end.map((x) => x[0].transcript).join(" ").trim(); sure = end.every((x) => x[0].confidence === 0 || x[0].confidence >= 0.5); } };
    r.onerror = (e) => { wrong = e.error; };
    r.onend = () => {
      if (mine !== turn.current) return; rec.current = null; setPartial("");
      if (said) { empty.current = 0; setTalk("thinking"); return now.current.onHeard(said, sure); }
      if (wrong && wrong !== "no-speech" && wrong !== "aborted") { stop(); return now.current.onNote(wrong === "not-allowed" || wrong === "service-not-allowed" ? "The microphone is blocked for Torch on this phone. You can type instead, or allow it in your browser's settings for this site." : wrong === "network" ? "Your browser needs the internet to turn speech into words. You can type instead." : "The microphone did not work. You can type instead."); }
      if (++empty.current >= 2) { stop(); return now.current.onNote("I heard nothing, so I stopped listening."); }
      again.current();
    };
    rec.current = r; setTalk("listening"); try { r.start(); } catch { stop(); }
  }, [hush, stop]);
  /** Listens while Torch speaks. What Torch itself says comes back through the microphone, so those words are left out; two others cut it short. */
  const listenOver = useCallback((spoken: string, cut: () => void) => {
    const R = recogniser(); if (!R) return; const mine = turn.current, r = new R(); let mineNow = false, said = ""; r.lang = now.current.lang; r.continuous = true; r.interimResults = true;
    r.onresult = (e) => {
      if (mine !== turn.current) return; const all = Array.from(e.results), words = notEcho(all.map((x) => x[0].transcript).join(" "), spoken); if (!mineNow && words.split(" ").length < 2) return;
      if (!mineNow) { mineNow = true; cut(); window.speechSynthesis.cancel(); setTalk("listening"); } said = words; setPartial(words); if (all.at(-1)!.isFinal) { r.onend = null; try { r.abort(); } catch { /* over */ } finish(); }
    };
    const finish = () => { if (mine !== turn.current || !mineNow) return; rec.current = null; setPartial(""); empty.current = 0; setTalk("thinking"); now.current.onHeard(said, true); };
    r.onerror = () => undefined; r.onend = finish; rec.current = r; try { r.start(); } catch { rec.current = null; }
  }, []);
  const again = useRef(listen); useEffect(() => { again.current = listen; }, [listen]);
  const speak = useCallback((text: string, force = false) => {
    const c = now.current, then = () => { if (on.current) again.current(); else setTalk("off"); };
    if (!canSpeak() || (c.muted && !force)) return then(); hush(); const mine = turn.current, u = new SpeechSynthesisUtterance(text); u.lang = c.lang; u.rate = c.rate; u.volume = c.volume / 100; const v = window.speechSynthesis.getVoices().find((x) => x.name === c.voice); if (v) u.voice = v;
    let cut = false; u.onend = u.onerror = () => { if (mine === turn.current && !cut) then(); }; setTalk("speaking"); window.speechSynthesis.speak(u); if (on.current && c.over) listenOver(text, () => { cut = true; });
  }, [hush, listenOver]);
  /** Torch speaks first and then listens, as in a conversation. */
  const begin = useCallback((text: string) => { on.current = true; empty.current = 0; speak(text, true); }, [speak]);
  const start = useCallback(() => { on.current = true; empty.current = 0; listen(); }, [listen]);
  // Leaving the page, locking the phone or switching apps ends it.
  useEffect(() => { const f = () => { if (document.hidden) stop(); }; document.addEventListener("visibilitychange", f); window.addEventListener("pagehide", stop); return () => { document.removeEventListener("visibilitychange", f); window.removeEventListener("pagehide", stop); on.current = false; hush(); }; }, [hush, stop]);
  return { talk, partial, start, stop, speak, listen, begin };
}

/** A plain, neutral tone made on the phone itself, so it needs no connection. False when the browser does not allow sound before a tap. */
export async function tone(volume: number, seconds = 20): Promise<{ played: boolean; stop: () => void }> {
  try {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!C) return { played: false, stop: () => undefined };
    const c = new C(); await Promise.race([c.resume(), new Promise((r) => setTimeout(r, 400))]); if (c.state !== "running") { void c.close(); return { played: false, stop: () => undefined }; }
    const g = c.createGain(); g.gain.value = 0; g.connect(c.destination); const top = Math.max(0.0001, volume / 100) * 0.5, s = c.createOscillator(); s.type = "sine"; s.connect(g);
    for (let t = 0; t < seconds; t += 2) { const a = c.currentTime + t, loud = top * Math.min(1, 0.3 + t / 10); s.frequency.setValueAtTime(523, a); s.frequency.setValueAtTime(659, a + 0.45); g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(loud, a + 0.05); g.gain.linearRampToValueAtTime(0, a + 0.95); }
    s.start(); s.stop(c.currentTime + seconds); const end = () => { try { s.stop(); } catch { /* ended */ } if (c.state !== "closed") void c.close(); }; s.onended = end; return { played: true, stop: end };
  } catch { return { played: false, stop: () => undefined }; }
}
