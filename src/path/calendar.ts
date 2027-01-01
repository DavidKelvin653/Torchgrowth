import { DateTime } from "luxon";

/** Shares of a 90-day launch. Each part ends on this day of the 90. */
const PARTS = [
  { end: 15, name: "Talk to people", do: "Interview people who have the problem." }, { end: 30, name: "Say it in one sentence", do: "Decide who it is for, what it does and why it is different." },
  { end: 45, name: "Useful posts", do: "Share help, not adverts. Answer every question." }, { end: 60, name: "Waiting list", do: "Open a page where people ask to be told. Only those who agree." },
  { end: 75, name: "First testers and creators", do: "Let a few people try it. Fix what stops them." }, { end: 89, name: "Show it and get ready", do: "Record a demo. Check everything in the list below." }, { end: 90, name: "Launch day", do: "Publish what you approved. Be there to answer." },
];
export type Phase = { name: string; do: string; from: string; to: string };
/** Works backwards from the date. Parts that are finished already (`done` = finished milestones) are left out. */
export function launchPlan(today: string, on: string, done: number[]): { days: number; phases: Phase[]; after: string; tight: boolean } {
  const start = DateTime.fromISO(today), end = DateTime.fromISO(on), days = Math.round(end.diff(start, "days").days); if (!(days > 0)) return { days, phases: [], after: "", tight: true };
  const first = done.includes(5) ? 4 : done.includes(3) ? (done.includes(2) ? 2 : 1) : 0, base = first ? PARTS[first - 1]!.end : 0, left = PARTS.slice(first, -1), span = 89 - base;
  // With only a few days the last parts matter most, so the earliest fall away.
  const kept = left.slice(Math.max(0, left.length - days)), lost = left.length - kept.length, zero = lost ? left[lost - 1]!.end - base : 0;
  let from = 0; const phases = kept.map((p, i) => { const to = i === kept.length - 1 ? days - 1 : Math.min(days - 1 - (kept.length - 1 - i), Math.max(from, Math.round(((p.end - base - zero) / (span - zero)) * days) - 1)); const x = { name: p.name, do: p.do, from: start.plus({ days: from }).toISODate()!, to: start.plus({ days: to }).toISODate()! }; from = to + 1; return x; });
  const last = PARTS.at(-1)!; return { days, phases: [...phases, { name: last.name, do: last.do, from: on, to: on }], after: end.plus({ days: 1 }).toISODate()!, tight: days < 14 };
}
