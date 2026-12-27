import { DateTime } from "luxon";

/** The sums behind bills and the monthly report, without a database. Whole kobo in and out. */
export type Repeat = "week" | "month" | "quarter" | "year";
export const REPEATS: Record<Repeat, { label: string; months: number }> = { week: { label: "Every week", months: 1 }, month: { label: "Every month", months: 1 }, quarter: { label: "Every 3 months", months: 3 }, year: { label: "Every year", months: 12 } };
/** The date of the n-th bill, always counted from the first one. The 31st becomes the last day of a shorter month and then goes back. */
export const billDate = (start: string, every: Repeat, n: number) => DateTime.fromISO(start, { zone: "UTC" }).plus(every === "week" ? { weeks: n } : { months: n * REPEATS[every].months }).toISODate()!;

const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
/** What one month carries of a bill that covers several. All shares together are exactly the bill. */
export function shareOf(amount: number, billedOn: string, months: number, month: string) {
  const i = index(month) - index(billedOn); if (i < 0 || i >= months) return 0;
  const upTo = (k: number) => Number((BigInt(amount) * BigInt(k)) / BigInt(months)); return upTo(i + 1) - upTo(i);
}

/**
 * Goods bought are a cost when they are sold, if the business keeps what its goods cost in Stock. Money the owner takes out is never a cost.
 * The report shows both on their own line, so a wrong word is easy to see.
 */
export const OWNER = "Owner took out";
export const kindOf = (category: string): "stock" | "owner" | "cost" => /^(stock|goods|restock|inventory)\b/i.test(category.trim()) ? "stock" : /^(owner|drawings?)\b/i.test(category.trim()) ? "owner" : "cost";

export type Cost = { name: string; amount: number };
export type Figures = {
  currency: string; sold: number; collected: number; owed: number; late: number; paidOut: number;
  /** What the business owes: bills, approved pay and approved commission. */ owe: { bills: number; pay: number; commission: number };
  /** Tax written on invoices is not the business's own money. */ tax: number; goods: number; costs: Cost[];
  /** Goods bought that become a cost when sold, and money the owner took. Neither is in `costs`. */ stockBought: number; ownerTook: number;
  /** Sales whose goods have no cost in Stock. Only for a business that keeps costs there. */ uncosted: number;
  earned: number;
};
export function workOut(x: Omit<Figures, "earned" | "costs" | "stockBought" | "ownerTook"> & { spent: Cost[]; tracksCost: boolean }): Figures {
  const { spent, tracksCost, ...rest } = x, by = new Map<string, Cost>(); let stockBought = 0, ownerTook = 0;
  for (const s of spent) {
    const kind = kindOf(s.name);
    if (kind === "owner") ownerTook += s.amount; else if (kind === "stock" && tracksCost) stockBought += s.amount;
    else { const k = s.name.trim().toLowerCase(), had = by.get(k); if (had) had.amount += s.amount; else by.set(k, { name: s.name.trim(), amount: s.amount }); }
  }
  const costs = [...by.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return { ...rest, costs, stockBought, ownerTook, earned: x.sold - x.tax - x.goods - costs.reduce((n, c) => n + c.amount, 0) };
}

/** What moved the result most since the month before, in the direction it moved. Null when nothing changed. */
export function biggestChange(now: Figures, before: Figures): { diff: number; name: string; by: number } | null {
  const diff = now.earned - before.earned; if (!diff) return null;
  const costs = new Map<string, [string, number]>(), add = (c: Cost, sign: number) => { const k = c.name.toLowerCase(), h = costs.get(k); costs.set(k, [h?.[0] ?? c.name, (h?.[1] ?? 0) + sign * c.amount]); };
  now.costs.forEach((c) => add(c, 1)); before.costs.forEach((c) => add(c, -1));
  // `effect` is on the result; `by` is the change of the thing itself.
  const all = [{ name: "Sales", by: now.sold - now.tax - before.sold + before.tax, effect: now.sold - now.tax - before.sold + before.tax }, { name: "Cost of goods", by: now.goods - before.goods, effect: before.goods - now.goods }, ...[...costs.values()].map(([name, n]) => ({ name, by: n, effect: -n }))];
  const top = all.filter((a) => Math.sign(a.effect) === Math.sign(diff)).sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))[0]!;
  return { diff, name: top.name, by: top.by };
}
