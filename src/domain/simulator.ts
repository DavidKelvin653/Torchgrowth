/**
 * Business Simulator (pure, no I/O). Each input is a range (low, likely, high). 4,000 seeded draws from triangular
 * distributions give a spread, so results are repeatable. Pessimistic / realistic / optimistic are the 10th, 50th and
 * 90th percentile of profit. Results describe the assumptions, not the future.
 */
export type Range = [number, number, number];
export type Field = { key: string; label: string; unit: "money" | "count" | "percent" | "months"; help?: string; start: Range; max?: number };
type V = Record<string, number>;
export type Template = { id: string; label: string; question: string; fields: Field[]; /** Result of the change versus not doing it. */ model: (v: V) => { revenue: number; cost: number } };

const f = (key: string, label: string, unit: Field["unit"], start: Range, help?: string, max?: number): Field => ({ key, label, unit, start, help, max });
const margin = f("margin", "Margin before marketing", "percent", [40, 55, 70], "What is left of each sale after product and delivery costs", 100);
const P = (x: number) => x / 100;

export const TEMPLATES: Template[] = [
  { id: "advertising", label: "Advertising campaign", question: "Will this budget pay for itself?", fields: [f("budget", "Budget", "money", [500, 500, 500]), f("cpc", "Cost per click", "money", [0.3, 0.6, 1.2]), f("conversion", "Clicks that buy", "percent", [0.5, 1.5, 3], undefined, 100), f("price", "Average sale", "money", [30, 40, 50]), margin],
    model: (v) => ({ revenue: (v.budget! / Math.max(v.cpc!, 0.0001)) * P(v.conversion!) * v.price! * P(v.margin!), cost: v.budget! }) },
  { id: "pricing", label: "Price change", question: "What happens to profit at the new price?", fields: [f("price", "Current price", "money", [40, 40, 40]), f("newPrice", "New price", "money", [46, 46, 46]), f("sales", "Sales per month now", "count", [80, 100, 120]), f("elasticity", "Sales lost per 1% increase", "percent", [0.4, 1, 2], "1 means a 10% rise loses 10% of sales. A price cut gains them.", 10), f("unitCost", "Cost per unit", "money", [16, 18, 20])],
    model: (v) => { const d = (v.newPrice! - v.price!) / Math.max(v.price!, 0.0001); const s = Math.max(0, v.sales! * (1 - d * v.elasticity!)); return { revenue: s * (v.newPrice! - v.unitCost!), cost: v.sales! * (v.price! - v.unitCost!) }; } },
  { id: "discount", label: "Discount or offer", question: "Do extra sales cover the discount?", fields: [f("price", "Normal price", "money", [40, 40, 40]), f("discount", "Discount", "percent", [15, 15, 15], undefined, 100), f("sales", "Normal sales in the period", "count", [80, 100, 120]), f("uplift", "Extra sales", "percent", [10, 30, 60], undefined, 1000), f("unitCost", "Cost per unit", "money", [16, 18, 20])],
    model: (v) => ({ revenue: v.sales! * (1 + P(v.uplift!)) * (v.price! * (1 - P(v.discount!)) - v.unitCost!), cost: v.sales! * (v.price! - v.unitCost!) }) },
  { id: "launch", label: "Product launch", question: "Can this launch recover its cost?", fields: [f("reach", "People reached", "count", [2000, 5000, 9000]), f("interest", "Visit or sign up", "percent", [2, 5, 9], undefined, 100), f("conversion", "Interested people who buy", "percent", [2, 6, 12], undefined, 100), f("price", "Price", "money", [30, 40, 50]), margin, f("cost", "Launch cost", "money", [300, 500, 900])],
    model: (v) => ({ revenue: v.reach! * P(v.interest!) * P(v.conversion!) * v.price! * P(v.margin!), cost: v.cost! }) },
  { id: "affiliate", label: "Affiliate programme", question: "Is the commission sustainable?", fields: [f("partners", "Active partners", "count", [3, 8, 15]), f("sales", "Sales per partner per month", "count", [0.5, 2, 5]), f("price", "Average sale", "money", [30, 40, 50]), margin, f("commission", "Commission", "percent", [15, 15, 15], undefined, 100), f("cost", "Monthly running cost", "money", [0, 50, 150])],
    model: (v) => { const r = v.partners! * v.sales! * v.price!; return { revenue: r * P(v.margin!), cost: r * P(v.commission!) + v.cost! }; } },
  { id: "subscription", label: "Subscription pricing", question: "What is a year of subscribers worth?", fields: [f("newPerMonth", "New subscribers per month", "count", [10, 25, 45]), f("price", "Monthly price", "money", [9, 12, 15]), f("churn", "Cancel each month", "percent", [3, 6, 12], undefined, 100), margin, f("acquisition", "Cost to win a subscriber", "money", [5, 12, 25]), f("months", "Months", "months", [12, 12, 12], undefined, 60)],
    model: (v) => { let subs = 0, revenue = 0; const m = Math.round(v.months!); for (let i = 0; i < m; i++) { subs = subs * (1 - P(v.churn!)) + v.newPerMonth!; revenue += subs * v.price! * P(v.margin!); } return { revenue, cost: v.newPerMonth! * m * v.acquisition! }; } },
  { id: "conversion", label: "Conversion improvement", question: "Is this improvement worth building?", fields: [f("visitors", "Visitors per month", "count", [1500, 2000, 2600]), f("conversion", "Conversion now", "percent", [1, 1.5, 2], undefined, 100), f("lift", "Relative improvement", "percent", [0, 12, 30], "Many real tests show no improvement, so keep the low end at 0", 500), f("price", "Average sale", "money", [30, 40, 50]), margin, f("cost", "Cost of the change", "money", [100, 200, 400]), f("months", "Months it lasts", "months", [3, 6, 12], undefined, 60)],
    model: (v) => ({ revenue: v.visitors! * P(v.conversion!) * P(v.lift!) * v.price! * P(v.margin!) * v.months!, cost: v.cost! }) },
  { id: "expansion", label: "New market", question: "How long can this market take to pay back?", fields: [f("setup", "Entry cost", "money", [1000, 2000, 4000]), f("monthly", "Monthly cost", "money", [100, 250, 500]), f("customers", "New customers per month", "count", [3, 12, 25]), f("price", "Average sale", "money", [30, 40, 50]), margin, f("months", "Months", "months", [12, 12, 12], undefined, 60)],
    model: (v) => ({ revenue: v.customers! * v.months! * v.price! * P(v.margin!), cost: v.setup! + v.monthly! * v.months! }) },
];

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function tri([a, m, b]: Range, u: number) { if (b <= a) return m; const c = (m - a) / (b - a); return u < c ? a + Math.sqrt(u * (b - a) * (m - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - m)); }

export type SimResult = { scenarios: { name: "Pessimistic" | "Realistic" | "Optimistic"; profit: number }[]; chanceOfProfit: number; likely: { revenue: number; cost: number; profit: number }; histogram: { from: number; to: number; share: number }[]; sensitivity: { key: string; label: string; low: number; high: number; swing: number }[]; draws: number };

export function problems(t: Template, inputs: Record<string, Range>): string[] {
  return t.fields.flatMap((x) => {
    const r = inputs[x.key];
    if (!Array.isArray(r) || r.length !== 3 || r.some((n) => typeof n !== "number" || !Number.isFinite(n))) return [`${x.label}: enter three numbers`];
    if (r.some((n) => n < 0 || n > 1e12)) return [`${x.label}: use numbers from 0 up`];
    if (!(r[0] <= r[1] && r[1] <= r[2])) return [`${x.label}: low, likely and high must go up`];
    return x.max !== undefined && r[2] > x.max ? [`${x.label}: at most ${x.max}`] : [];
  });
}

export function simulate(templateId: string, inputs: Record<string, Range>, draws = 4000, seed = 42): SimResult {
  const t = TEMPLATES.find((x) => x.id === templateId);
  if (!t) throw new Error("Unknown template");
  const bad = problems(t, inputs);
  if (bad.length) throw new Error(bad.join("; "));
  const rand = rng(seed);
  const profit = (v: V) => { const m = t.model(v); return m.revenue - m.cost; };
  const out: number[] = [];
  for (let i = 0; i < draws; i++) out.push(profit(Object.fromEntries(t.fields.map((x) => [x.key, tri(inputs[x.key]!, rand())]))));
  out.sort((a, b) => a - b);
  const at = (p: number) => out[Math.min(draws - 1, Math.floor(p * draws))]!;
  const mid = Object.fromEntries(t.fields.map((x) => [x.key, inputs[x.key]![1]]));
  const m = t.model(mid);
  const lo = at(0.01), hi = at(0.99), bins = 24, w = (hi - lo) / bins || 1;
  const histogram = Array.from({ length: bins }, (_, i) => ({ from: lo + i * w, to: lo + (i + 1) * w, share: 0 }));
  for (const x of out) if (x >= lo && x <= hi) histogram[Math.min(bins - 1, Math.floor((x - lo) / w))]!.share += 1 / draws;
  const sensitivity = t.fields.map((x) => { const low = profit({ ...mid, [x.key]: inputs[x.key]![0] }), high = profit({ ...mid, [x.key]: inputs[x.key]![2] }); return { key: x.key, label: x.label, low, high, swing: Math.abs(high - low) }; }).filter((x) => x.swing > 1e-9).sort((a, b) => b.swing - a.swing);
  return { scenarios: [{ name: "Pessimistic", profit: at(0.1) }, { name: "Realistic", profit: at(0.5) }, { name: "Optimistic", profit: at(0.9) }], chanceOfProfit: out.filter((x) => x > 0).length / draws, likely: { ...m, profit: m.revenue - m.cost }, histogram, sensitivity, draws };
}
