/**
 * Understands a short spoken or typed sentence with fixed rules. No model, no cost, and nothing leaves the device for it.
 * What is not understood is never guessed: the person is asked, or may take it to the Arena.
 */
export type Clock = { h: number; m: number; /** 0 is today, 1 is tomorrow, null is the next time it is that late. */ day: 0 | 1 | null; /** "nine": morning or evening was not said. */ bare: boolean };
export type Heard =
  | { do: "why" | "more" | "again" | "slower" | "faster" | "mute" | "stop" | "questions" | "yes" | "no" | "snooze" | "unknown" }
  | { do: "short"; minutes: number } | { do: "remind"; what: string; at: Clock | { inMinutes: number } | null } | { do: "move"; at: Clock | { inMinutes: number } | null } | { do: "time"; at: Clock | { inMinutes: number } }
  | { do: "draft"; text: string } | { do: "refuse"; what: "pay" | "message" | "decide" };
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty five": 45, "forty-five": 45, sixty: 60 };
const N = `(\\d{1,2}|${Object.keys(NUM).sort((a, b) => b.length - a.length).join("|")})`, num = (s: string) => NUM[s] ?? Number(s);

export function timeIn(text: string): { at: Clock | { inMinutes: number }; found: string } | null {
  const t = text.toLowerCase(), day = /\btomorrow\b/.test(t) ? 1 : /\btoday\b|\btonight\b/.test(t) ? 0 : null;
  const soon = new RegExp(`\\bin (?:${N}|an?|half an) (minutes?|hours?)\\b`).exec(t);
  if (soon) { const half = soon[0].includes("half an"), n = half ? 0.5 : soon[1] ? num(soon[1]) : 1, mins = n * (soon[2]!.startsWith("hour") ? 60 : 1); return mins >= 1 && mins <= 1440 ? { at: { inMinutes: mins }, found: soon[0] } : null; }
  if (/\b(at )?(noon|midday)\b/.test(t)) return { at: { h: 12, m: 0, day, bare: false }, found: /\b(at )?(noon|midday)\b/.exec(t)![0] };
  const half = new RegExp(`\\b(?:at )?half past ${N}( ?[ap]\\.?m\\b\\.?| in the (?:morning|afternoon|evening)| tonight)?`).exec(t);
  const full = half ? null : (new RegExp(`\\b(?:at |to |for )?${N}(?:[:.]([0-5]\\d))?( ?[ap]\\.?m\\b\\.?| in the (?:morning|afternoon|evening)| at night| tonight| o'?clock)`).exec(t) ?? new RegExp(`\\b(?:at|to|for) ${N}(?:[:.]([0-5]\\d))?(?! ?(?:minutes?|hours?|days?|people|questions?))\\b()`).exec(t) ?? /(?:^|\s)(\d{1,2}):([0-5]\d)()/.exec(t) ?? new RegExp(`^${N}()()$`).exec(t.trim()));
  const x = half ?? full; if (!x) return null;
  let h = num(x[1]!); const m = half ? 30 : Number(x[2] || 0), part = (half ? x[2] : x[3]) ?? ""; if (!(h >= 0 && h <= 23)) return null;
  const pm = /p|afternoon|evening|night/.test(part), am = /a\.?m|morning/.test(part); if ((pm || am) && h > 12) return null;
  if (pm && h < 12) h += 12; if (am && h === 12) h = 0;
  return { at: { h, m, day, bare: !pm && !am && h >= 1 && h <= 12 }, found: x[0] };
}
const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.:;]+|[\s,;:]+$/g, "").trim();

export function understand(raw: string): Heard {
  const text = clean(raw).slice(0, 1000), t = text.toLowerCase().replace(/[’`]/g, "'").replace(/[.!?]+$/, ""), is = (r: RegExp) => r.test(t);
  if (!t) return { do: "unknown" };
  if (is(/^(stop|stop it|stop listening|that's all|that is all|goodbye|bye|dismiss|end|quit|enough)$/)) return { do: "stop" };
  if (is(/^(mute|be quiet|quiet|silence|stop talking|don't speak)$/)) return { do: "mute" };
  if (is(/\bsnooze\b|^(five|ten) more minutes$/)) return { do: "snooze" };
  if (is(/\b(slower|slow down|too fast)\b/)) return { do: "slower" }; if (is(/\b(faster|speed up|too slow)\b/)) return { do: "faster" };
  // Before everything that changes something: words that would reach other people or move money only ever become a draft or a no.
  const remind = /\bremind me\b/.exec(t);
  if (!remind) {
    if (is(/\b(pay|refund|transfer|withdraw|discount)\b/) && !is(/^(why|what|how|who)\b/)) return { do: "refuse", what: "pay" };
    if (is(/\b(approve|accept|reject|sign up|enrol|subscribe)\b/) && !is(/^(why|what|how|who)\b/)) return { do: "refuse", what: "decide" };
    const post = /^(?:please |can you |could you )*(?:(?:draft|write|prepare|make|create) (?:me )?(?:a |an |the )?(?:post|draft|caption)|post|publish|share|announce)\b(?: (?:it|this|that|now))*(?: (?:on|to) (?:linkedin|facebook|instagram|tiktok|youtube|my page))?(?: (?:saying|that says|about|that))?[ ,:]*/i.exec(text);
    if (post) return { do: "draft", text: clean(text.slice(post[0].length)) };
    if (is(/\b(send|message|email|call|whatsapp|reply to|write to)\b/) && !is(/^(why|what|how|who)\b/)) return { do: "refuse", what: "message" };
  }
  if (is(/\bquestions?\b/) && is(/\b(draft|write|make|prepare|give|ask|three|3)\b/)) { if (!remind) return { do: "questions" }; }
  const when = timeIn(t);
  if (remind) { let what = text.slice(remind.index + remind[0].length); if (when) { const i = what.toLowerCase().indexOf(when.found.trim()); if (i >= 0) what = what.slice(0, i) + what.slice(i + when.found.trim().length); } return { do: "remind", what: clean(clean(what.replace(/\b(tomorrow|today|tonight|after \w+|before \w+|later|soon|in the (morning|afternoon|evening))\b/gi, " ")).replace(/^(to|about|that) /i, "")).slice(0, 300), at: when?.at ?? null }; }
  if (is(/^(please )?(move|change|shift|push) (it|that|this|the reminder|my reminder)\b/)) return { do: "move", at: when?.at ?? null };
  const only = new RegExp(`\\b(?:only|just)\\b.*?\\b${N} ?min`).exec(t); if (only) return { do: "short", minutes: num(only[1]!) };
  if (is(/\b(why|how do you know|how come|what makes you|where (did|does) (that|this)|source|are you sure|compared (to|with) what)\b/)) return { do: "why" };
  if (is(/\b(what else|something else|anything else|another|next one|other ideas?)\b/)) return { do: "more" };
  if (is(/\b(again|repeat|say that|pardon|sorry|what did you say)\b/)) return { do: "again" };
  if (when && t.length < 40) return { do: "time", at: when.at };
  if (is(/^(yes|yeah|yep|ok|okay|sure|please|please do|let's|let's do it|let us|go ahead|do it)\b/)) return { do: "yes" }; if (is(/^(no|nope|not now|no thanks|not today|nothing)\b/)) return { do: "no" };
  return { do: "unknown" };
}
