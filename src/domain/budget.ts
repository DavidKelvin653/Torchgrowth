import { DateTime } from "luxon";

/**
 * Ad budget intelligence: deterministic arithmetic from the owner's own inputs and the owner's real
 * results copied from the ad platform. No built-in market benchmarks (they would be invented data).
 * Torch Growth never holds or charges ad money; the owner pays each ad platform directly.
 */
export type PlanInput = {
  total_budget: string | number; starts_on: string; ends_on: string; objective: "clicks" | "conversions" | "reach";
  benchmark_cpc: string | number | null; benchmark_cpm: string | number | null; benchmark_cvr: string | number | null;
  product_price: string | number | null; gross_margin_pct: string | number | null;
};
export type ResultRow = { spend: string | number; impressions: number | null; clicks: number | null; conversions: number | null; revenue?: string | number | null };
type Src = "your results" | "your benchmark" | null;

const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

export function computePlan(p: PlanInput, results: ResultRow[], today: string) {
  const total = Number(p.total_budget);
  const start = DateTime.fromISO(p.starts_on), end = DateTime.fromISO(p.ends_on), now = DateTime.fromISO(today);
  const days = Math.round(end.diff(start, "days").days) + 1;
  const daily = total / days;
  const spent = results.reduce((s, r) => s + Number(r.spend), 0);
  const imp = results.reduce((s, r) => s + (r.impressions ?? 0), 0);
  const clicks = results.reduce((s, r) => s + (r.clicks ?? 0), 0);
  const conv = results.reduce((s, r) => s + (r.conversions ?? 0), 0);
  const withRevenue = results.filter((r) => r.revenue !== null && r.revenue !== undefined);
  const revenue = withRevenue.reduce((s, r) => s + Number(r.revenue), 0);
  const roas = withRevenue.length && spent > 0 ? revenue / spent : null;

  const pick = (actual: number | null, bench: number | null): [number | null, Src] => (actual !== null ? [actual, "your results"] : bench !== null ? [bench, "your benchmark"] : [null, null]);
  const [cpc, cpcSrc] = pick(clicks > 0 ? spent / clicks : null, num(p.benchmark_cpc));
  const [cpm, cpmSrc] = pick(imp > 0 ? (spent / imp) * 1000 : null, num(p.benchmark_cpm));
  const [cvrPct, cvrSrc] = pick(clicks > 0 && results.some((r) => r.conversions !== null) ? (conv / clicks) * 100 : null, num(p.benchmark_cvr));
  const cvr = cvrPct !== null ? cvrPct / 100 : null;

  const price = num(p.product_price), margin = num(p.gross_margin_pct);
  const breakEvenCpa = price !== null && margin !== null ? price * (margin / 100) : null;
  const cpa = cpc !== null && cvr ? cpc / cvr : null;
  const maxCpc = breakEvenCpa !== null && cvr ? breakEvenCpa * cvr : null;

  const needs: string[] = [];
  if (cpc === null && p.objective !== "reach") needs.push("cost per click (enter a benchmark or record real results)");
  if (cpm === null && p.objective === "reach") needs.push("cost per 1,000 impressions");
  if (cvr === null && p.objective === "conversions") needs.push("conversion rate");
  if (breakEvenCpa === null && p.objective === "conversions") needs.push("product price and gross margin, for profitability");

  const elapsed = Math.min(days, Math.max(0, Math.floor(now.diff(start, "days").days) + 1));
  const expected = daily * elapsed;
  let pacing: "not started" | "on track" | "underspending" | "overspending" | "finished" = "not started";
  if (elapsed > 0) {
    const ratio = expected ? spent / expected : 0;
    pacing = elapsed >= days && now > end ? "finished" : ratio > 1.15 ? "overspending" : results.length && ratio < 0.85 ? "underspending" : "on track";
  }

  const advice: string[] = [];
  if (cpa !== null && breakEvenCpa !== null) {
    if (cpa > breakEvenCpa) advice.push(`Each sale costs about ${cpa.toFixed(2)} but earns ${breakEvenCpa.toFixed(2)} gross profit. At this conversion rate the cost per click must stay below ${maxCpc!.toFixed(2)}, or the landing page must convert better, before scaling.`);
    else advice.push(`Each sale costs about ${cpa.toFixed(2)} against ${breakEvenCpa.toFixed(2)} gross profit: ${(breakEvenCpa - cpa).toFixed(2)} headroom per sale. Highest affordable cost per click: ${maxCpc!.toFixed(2)}.`);
  }
  if (roas !== null) advice.push(roas >= 1 ? `Return on ad spend ${roas.toFixed(2)}: each 1 spent returned ${roas.toFixed(2)} in recorded revenue.` : `Return on ad spend ${roas.toFixed(2)}: recorded revenue is below spend. Review targeting and creative before adding budget.`);
  if (pacing === "overspending") advice.push(`Spend is ${Math.round((spent / expected - 1) * 100)}% ahead of plan. Lower the daily cap in the ad platform to about ${(Math.max(0, total - spent) / Math.max(1, days - elapsed)).toFixed(2)} to finish on budget.`);
  if (pacing === "underspending") advice.push(`Spend is behind plan. Remaining budget per day: ${(Math.max(0, total - spent) / Math.max(1, days - elapsed)).toFixed(2)}.`);

  return {
    days, dailyBudget: daily, spent, remaining: Math.max(0, total - spent), elapsedDays: elapsed, expectedSpend: expected, pacing,
    cpc: { value: cpc, source: cpcSrc }, cpm: { value: cpm, source: cpmSrc }, cvrPct: { value: cvrPct, source: cvrSrc },
    projected: {
      clicks: cpc ? Math.floor(total / cpc) : null,
      impressions: cpm ? Math.floor((total / cpm) * 1000) : null,
      conversions: cpc && cvr ? Math.floor((total / cpc) * cvr) : null,
    },
    cpa, breakEvenCpa, maxAffordableCpc: maxCpc, needs, advice,
    actual: { impressions: imp, clicks, conversions: conv, revenue: withRevenue.length ? revenue : null }, roas,
  };
}
