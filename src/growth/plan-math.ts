/** The arithmetic of a monthly advertising plan. Used by the page and by the server. */
export type Share = { key: string; percent: number };
export type Month = { month: string; currency: string; total: number; shares: Share[] };
export const PLAN_CHANNELS = [["meta", "Meta"], ["tiktok", "TikTok"], ["youtube", "YouTube"], ["google", "Google"], ["linkedin", "LinkedIn"], ["x", "X (Twitter)"]] as const;
export type Week = { key: string; week: string; spend: number; views: number; clicks: number };
export type Rates = { key: string; weeks: number; clicks: [number, number]; views: [number, number] };
const cut = (x: number[], p: number) => { const s = [...x].sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i); return s[lo]! + (s[Math.ceil(i)]! - s[lo]!) * (i - lo); };
/** What one unit of money brought in an ordinary week: from the weaker quarter to the better quarter of the weeks. Needs three weeks. */
export function ratesOf(w: Week[]): Rates[] {
  return [...new Set(w.map((x) => x.key))].flatMap((key) => { const own = w.filter((x) => x.key === key && x.spend > 0); if (own.length < 3) return []; const c = own.map((x) => x.clicks / x.spend), v = own.map((x) => x.views / x.spend); return [{ key, weeks: own.length, clicks: [cut(c, 0.25), cut(c, 0.75)] as [number, number], views: [cut(v, 0.25), cut(v, 0.75)] as [number, number] }]; });
}
/** The plan times those rates. Channels without enough history are named and left out. */
export function project(total: number, shares: Share[], rates: Rates[]) {
  const on = shares.filter((s) => s.percent > 0), known = on.filter((s) => rates.some((r) => r.key === s.key)), sum = (f: "clicks" | "views", i: 0 | 1) => known.reduce((n, s) => n + (total * s.percent) / 100 * rates.find((r) => r.key === s.key)![f][i], 0), money = known.reduce((n, s) => n + (total * s.percent) / 100, 0), clicks: [number, number] = [sum("clicks", 0), sum("clicks", 1)];
  return { known: known.map((s) => s.key), unknown: on.filter((s) => !known.includes(s)).map((s) => s.key), views: [sum("views", 0), sum("views", 1)] as [number, number], clicks, cpc: clicks[0] > 0 ? [money / clicks[1], money / clicks[0]] as [number, number] : null };
}
/** Moves one slider. The others keep their proportions, and together they stay 100. */
export function move(shares: Share[], key: string, to: number): Share[] {
  const v = Math.round(Math.min(100, Math.max(0, to))), rest = shares.filter((s) => s.key !== key); if (!rest.length) return [{ key, percent: 100 }]; const sum = rest.reduce((n, s) => n + s.percent, 0), left = 100 - v, raw = rest.map((s) => (sum ? (s.percent / sum) * left : left / rest.length)), low = raw.map(Math.floor); let miss = left - low.reduce((a, b) => a + b, 0);
  for (const i of raw.map((x, i) => [x - low[i]!, i] as const).sort((a, b) => b[0] - a[0]).map(([, i]) => i)) if (miss > 0) { low[i]!++; miss--; }
  return shares.map((s) => (s.key === key ? { key, percent: v } : { key: s.key, percent: low[rest.findIndex((r) => r.key === s.key)]! }));
}
