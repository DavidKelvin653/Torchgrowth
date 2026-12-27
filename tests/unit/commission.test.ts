import { expect, it } from "vitest";
import { divide, earned, periodOf, toRate, type Rule, type Term, type Terms } from "@/lib/commission";

const pct = (rate_bp: number): Term => ({ type: "percent", rate_bp }), fix = (amount: number, per: "item" | "sale", currency = "NGN"): Term => ({ type: "fixed", amount, per, currency });
const rule = (term: Term, o: Partial<Rule> = {}): Rule => ({ product_id: null, product_kind: null, mine: false, term, ...o }), terms = (...rules: Rule[]): Terms => ({ own: null, rules, kinds: { plot: "other", survey: "service" } });
const sale = (items: [string | null, number, number][], o: object = {}) => ({ items: items.map(([productId, quantity, unitPrice]) => ({ productId, quantity, unitPrice })), discount: 0, currency: "NGN", total: items.reduce((n, [, q, u]) => n + q * u, 0), ...o });

it("takes a percentage of the goods after discount, never of tax and delivery, and only for money that came in", () => {
  const s = sale([["plot", 1, 1_000_000]], { discount: 100_000, total: 1_017_500 }); expect(earned(s, terms(rule(pct(500))), 10_000, 1_017_500)).toBe(45_000); expect(earned(s, terms(rule(pct(500))), 10_000, 508_750)).toBe(22_500); expect(earned(s, terms(rule(pct(500))), 10_000, 0)).toBe(0); expect(earned(s, terms(rule(pct(500))), 10_000, 9e9)).toBe(45_000);
});
it("uses the closest rate for each item", () => {
  const all = [rule(pct(100)), rule(pct(200), { mine: true }), rule(pct(300), { product_kind: "service" }), rule(pct(400), { product_kind: "service", mine: true }), rule(pct(500), { product_id: "plot" }), rule(pct(600), { product_id: "plot", mine: true })], one = (r: Rule[], p: string | null) => earned(sale([[p, 1, 10_000]]), terms(...r), 10_000, 10_000);
  expect([one(all, "plot"), one(all.slice(0, 5), "plot"), one(all, "survey"), one(all.slice(0, 3), "survey"), one(all, null), one(all.slice(0, 1), null), one([], null)]).toEqual([600, 500, 400, 300, 200, 100, 0]);
  expect(earned(sale([["plot", 1, 10_000], ["survey", 1, 10_000]]), terms(...all), 10_000, 20_000)).toBe(1000); expect(earned(sale([["plot", 1, 10_000]]), { ...terms(...all), own: pct(1000) }, 10_000, 10_000)).toBe(1000);
});
it("pays fixed amounts per item or once per sale, only in their own currency, in step with the money", () => {
  const s = sale([["plot", 3, 10_000], [null, 1, 10_000]]); expect(earned(s, terms(rule(fix(500, "item"))), 10_000, 40_000)).toBe(2000); expect(earned(s, terms(rule(fix(500, "sale"))), 10_000, 40_000)).toBe(500); expect(earned(s, terms(rule(fix(500, "sale"))), 5000, 20_000)).toBe(125);
  expect(earned(s, terms(rule(fix(500, "sale", "USD"), { mine: true }), rule(pct(100))), 10_000, 40_000)).toBe(400);
});
it("stays exact with very large sales, and parts never add up to more than the whole", () => {
  const s = sale([[null, 1, 10_000_000_000_000]]); expect(earned(s, terms(rule(pct(333))), 10_000, 10_000_000_000_000)).toBe(333_000_000_000); const t = sale([[null, 1, 1001]]); expect([3333, 3333, 3334].reduce((n, x) => n + earned(t, terms(rule(pct(1000))), x, 1001), 0)).toBeLessThanOrEqual(100);
});
it("reads percentages, periods and shares", () => {
  expect(["5", "2.5%", "2,25", "100", "101", "x", "-1", "2.555"].map(toRate)).toEqual([500, 250, 225, 10_000, null, null, null, null]); expect(periodOf("2027-02-14", "month")).toEqual({ key: "2027-02", from: "2027-02-01", to: "2027-03-01", before: "2027-01-31" }); expect(periodOf("2026-12-31", "quarter")).toEqual({ key: "2026-Q4", from: "2026-10-01", to: "2027-01-01", before: "2026-09-30" });
  expect(divide(100, [1, 1, 1])).toEqual([34, 33, 33]); expect(divide(5, [7000, 3000]).reduce((a, b) => a + b)).toBe(5);
});
