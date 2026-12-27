/** The sums behind one pay, without a database. Whole kobo in and out. */
export type Every = "month" | "week";
export type PayItem = { name: string; kind: "add" | "deduct"; amount: number | null; rateBp: number | null; passOn: boolean };
export type Line = { kind: "salary" | "add" | "deduct" | "advance"; name: string; amount: number; passOn?: boolean; advanceId?: string };
export type Period = { from: string; to: string };
const iso = (d: Date) => d.toISOString().slice(0, 10), utc = (day: string) => new Date(`${day}T00:00:00Z`), days = (a: string, b: string) => Math.round((+utc(b) - +utc(a)) / 86_400_000) + 1;
/** The month, or the week from Monday to Sunday, that a day is in. Both ends belong to it. */
export function payPeriod(day: string, every: Every): Period {
  const d = utc(day);
  if (every === "month") return { from: `${day.slice(0, 7)}-01`, to: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))) };
  const from = new Date(+d - ((d.getUTCDay() + 6) % 7) * 86_400_000); return { from: iso(from), to: iso(new Date(+from + 6 * 86_400_000)) };
}
export const nextPeriod = (p: Period, every: Every) => payPeriod(iso(new Date(+utc(p.to) + 86_400_000)), every);
/** The day to pay in this month. Day 31 means the last day of a shorter month. */
export const paydayIn = (month: Period, payday: number) => `${month.from.slice(0, 8)}${String(Math.min(payday, Number(month.to.slice(8)))).padStart(2, "0")}`;
export type Worked = { lines: Line[]; gross: number; net: number; /** Deductions are more than the pay. */ short: number };
/**
 * Someone who starts or leaves inside the period gets their days of it. A percentage is of that salary. An advance is taken back last
 * and only as far as there is pay left, so nobody's pay goes below zero because of it.
 */
export function workPay(p: Period, s: { salary: number; startsOn: string; endsOn: string | null }, items: PayItem[], advances: { id: string; back: number; left: number }[]): Worked {
  const from = s.startsOn > p.from ? s.startsOn : p.from, to = s.endsOn && s.endsOn < p.to ? s.endsOn : p.to, all = days(p.from, p.to), here = Math.max(0, days(from, to)), pay = Number((BigInt(s.salary) * BigInt(here)) / BigInt(all));
  const lines: Line[] = [{ kind: "salary", name: here < all ? `Salary for ${here} of ${all} days` : "Salary", amount: pay }], of = (i: PayItem) => i.amount ?? Number((BigInt(pay) * BigInt(i.rateBp!)) / 10_000n);
  for (const kind of ["add", "deduct"] as const) for (const i of items) if (i.kind === kind && of(i) > 0) lines.push({ kind, name: i.name, amount: of(i), ...(i.passOn ? { passOn: true } : {}) });
  const sum = (k: Line["kind"][]) => lines.filter((l) => k.includes(l.kind)).reduce((n, l) => n + l.amount, 0), gross = sum(["salary", "add"]); let left = gross - sum(["deduct"]);
  if (left < 0) return { lines, gross, net: 0, short: -left };
  for (const a of advances) { const take = Math.min(a.back, a.left, left); if (take > 0) { lines.push({ kind: "advance", name: "Advance paid back", amount: take, advanceId: a.id }); left -= take; } }
  return { lines, gross, net: left, short: 0 };
}
