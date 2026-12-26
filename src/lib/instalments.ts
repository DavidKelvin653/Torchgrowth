/** Paying in parts. No imports, so the form, the server and the customer's page work the same dates and amounts out. */
export type Part = { on: string; amount: number };
/** By this day, this much must have been paid in total. */
export type Step = { on: string; upto: number };
export const EVERY = { week: "Every week", twoWeeks: "Every two weeks", month: "Every month" } as const;
export type Every = keyof typeof EVERY;
export const MAX_PARTS = 60;

/** The 31st becomes the last day of a shorter month, and the 31st again after it. */
export function addTo(iso: string, every: Every, n: number) {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number], end = (t: Date) => t.toISOString().slice(0, 10);
  if (every !== "month") return end(new Date(Date.UTC(y, m - 1, d + n * (every === "week" ? 7 : 14))));
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); return end(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}
/** Equal whole amounts. The last one takes what is left over, so the parts always add up. */
export function splitParts(rest: number, count: number, first: string, every: Every): Part[] {
  const unit = rest >= count * 100 ? 100 : 1, each = Math.floor(rest / count / unit) * unit;
  return Array.from({ length: count }, (_, n) => ({ on: addTo(first, every, n), amount: n === count - 1 ? rest - each * (count - 1) : each }));
}
/** Why these parts cannot be used, or null. */
export function planProblem(c: { deposit: number; dueOn: string | null; plan: Part[] }, total: number) {
  if (!c.plan.length) return null;
  const sum = c.plan.reduce((n, p) => n + p.amount, 0);
  if (c.deposit + sum !== total) return "The parts do not add up to the total";
  if (c.plan.some((p, n) => n > 0 && p.on <= c.plan[n - 1]!.on)) return "Each part needs a later date than the one before it";
  if (c.deposit > 0 && !c.dueOn) return "Say when the deposit is due";
  if (c.deposit > 0 && c.dueOn! > c.plan[0]!.on) return "The deposit must be due before the first part";
  return null;
}
export function stepsOf(c: { deposit: number; dueOn: string | null; plan: Part[] }): Step[] {
  if (!c.plan.length) return [];
  let sum = 0; return [...(c.deposit > 0 ? [{ on: c.dueOn!, amount: c.deposit }] : []), ...c.plan].map((p) => ({ on: p.on, upto: (sum += p.amount) }));
}
/** The first step that is not covered, or the last one when all are. */
export const nextDue = (steps: Step[], received: number) => (steps.find((s) => s.upto > received) ?? steps.at(-1))?.on ?? null;
/** What to pay now: everything due by today, and at least the next part. */
export function planNow(steps: Step[], received: number, today: string) {
  const next = steps.find((s) => s.upto > received)?.upto ?? received, due = steps.reduce((n, s) => (s.on <= today ? s.upto : n), 0);
  return Math.max(next, due) - received;
}
export type Line = { label: string; on: string; amount: number; left: number; state: "paid" | "part" | "late" | "open" };
export function schedule(steps: Step[], deposit: number, received: number, today: string): Line[] {
  return steps.map((s, n) => {
    const before = steps[n - 1]?.upto ?? 0, amount = s.upto - before, left = Math.max(0, s.upto - Math.max(received, before));
    return { label: deposit > 0 ? (n === 0 ? "Deposit" : `Part ${n}`) : `Part ${n + 1}`, on: s.on, amount, left, state: left === 0 ? "paid" : s.on < today ? "late" : left < amount ? "part" : "open" };
  });
}
