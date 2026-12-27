/** The sums behind commission, without a database. Whole kobo in, whole kobo out, always rounded down. */
export type Term = { type: "percent"; rate_bp: number } | { type: "fixed"; amount: number; currency: string; per: "item" | "sale" };
export type Rule = { product_id: string | null; product_kind: string | null; mine: boolean; term: Term };
/** A copy of the rates taken with the sale. `own` is a rate agreed for this one sale. */
export type Terms = { own: Term | null; rules: Rule[]; kinds: Record<string, string> };
export type SaleItem = { quantity: number; unitPrice: number; productId: string | null };

/** The closest rate wins: this product, then this kind of product, then the person, then the business. Within each, the person's own first. */
const closeness = (r: Rule) => (r.product_id ? 4 : r.product_kind ? 2 : 0) + (r.mine ? 1 : 0);
export function ruleFor(t: Terms, productId: string | null, currency: string): { term: Term; key: string } | null {
  const usable = (x: Term) => x.type === "percent" || x.currency === currency;
  if (t.own) return usable(t.own) ? { term: t.own, key: "own" } : null;
  const kind = productId ? t.kinds[productId] : undefined;
  const r = t.rules.filter((x) => usable(x.term) && (!x.product_id || x.product_id === productId) && (!x.product_kind || x.product_kind === kind)).sort((a, b) => closeness(b) - closeness(a))[0];
  return r ? { term: r.term, key: `${r.product_id ?? r.product_kind ?? "all"}:${r.mine}` } : null;
}
type Sale = { items: SaleItem[]; discount: number; currency: string; total: number };
/** One person's part for `got` of the total. The discount is spread over the items; tax and delivery never earn anything. */
export function earned(s: Sale, t: Terms, shareBp: number, got: number): number {
  if (s.total <= 0 || got <= 0) return 0;
  const big = BigInt, sub = s.items.reduce((n, i) => n + big(i.quantity) * big(i.unitPrice), 0n), once = new Set<string>();
  let rate = 0n, fixed = 0n;
  for (const i of s.items) {
    const r = ruleFor(t, i.productId, s.currency); if (!r) continue;
    if (r.term.type === "percent") rate += big(i.quantity) * big(i.unitPrice) * big(r.term.rate_bp);
    else if (r.term.per === "item") fixed += big(i.quantity) * big(r.term.amount);
    else if (!once.has(r.key)) { once.add(r.key); fixed += big(r.term.amount); }
  }
  const den = (sub || 1n) * 10_000n, num = rate * (sub - big(s.discount)) + fixed * den;
  return Number((num * big(shareBp) * big(Math.min(got, s.total))) / (den * 10_000n * big(s.total)));
}
export const percent = (bp: number) => `${bp / 100}%`;
/** "2.5" and "2.5%" become 250. Null when it is not a percentage from 0 to 100. */
export const toRate = (t: string) => { const m = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/.exec(t.trim()), n = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : -1; return n >= 0 && n <= 10_000 ? n : null; };
export type Period = "month" | "quarter";
/** The period a day belongs to: "2027-02" or "2027-Q1", with its first day and the first day after it. */
export function periodOf(day: string, p: Period) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7)), first = p === "month" ? m : m - ((m - 1) % 3), len = p === "month" ? 1 : 3, iso = (mm: number) => new Date(Date.UTC(y, mm - 1, 1)).toISOString().slice(0, 10);
  return { key: p === "month" ? `${y}-${String(m).padStart(2, "0")}` : `${y}-Q${(first + 2) / 3}`, from: iso(first), to: iso(first + len), before: new Date(Date.UTC(y, first - 1, 0)).toISOString().slice(0, 10) };
}
/** Splits a whole amount by shares. What is left over goes to the first ones, so the parts always add up. */
export function divide(amount: number, shares: number[]) {
  const all = shares.reduce((a, b) => a + b, 0), out = shares.map((s) => Number((BigInt(amount) * BigInt(s)) / BigInt(all || 1)));
  for (let left = amount - out.reduce((a, b) => a + b, 0), n = 0; left > 0; left--, n++) out[n % out.length]!++;
  return out;
}
