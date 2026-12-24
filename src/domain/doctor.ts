import { q } from "@/lib/db";
import { fmtMetric, money, periodStats, primaryCurrency, readMetric, type MetricKey, type Period } from "./metrics";
import { propose } from "./proposals";

/**
 * Revenue Doctor: compares the last 30 days with the 30 before and checks each part of the revenue path.
 * Every check states its sample and refuses to diagnose when the sample is too small.
 * Thresholds are Torch's own starting points, not industry benchmarks, and are shown to the owner.
 */
export type Status = "problem" | "watch" | "healthy" | "no_data";
export type Check = { id: string; area: string; title: string; status: Status; value: string; previous: string; sample: string; finding: string; rule: string; metric: MetricKey | null; lossEstimate: number | null; fix: { title: string; objective: string; agents: string[]; success: string } | null };

const FIX: Record<string, NonNullable<Check["fix"]>> = {
  conversion: { title: "Improve click-to-sale conversion", agents: ["tracker", "seo", "creative"], success: "Click-to-sale rate is higher than before the mission", objective: "Find out why visitors who click our links do not buy. Compare the best and worst converting links and posts, review the landing pages behind them, and prepare improved copy and one experiment to test the strongest change. Prepare drafts only." },
  average: { title: "Raise the average sale", agents: ["commerce", "creative"], success: "Average sale value rises", objective: "Use order history to find products bought together and prepare one bundle or add-on offer, with copy, as a draft promotion for the owner to approve." },
  repeat: { title: "Bring customers back", agents: ["crm", "mail", "creative"], success: "Repeat customer rate rises", objective: "Identify customers who bought once and have been quiet, build a segment of those who agreed to marketing email, and draft a short follow-up sequence. Do not send anything without approval." },
  carts: { title: "Recover abandoned carts", agents: ["commerce", "mail"], success: "Cart recovery rate rises", objective: "Review abandoned carts and draft a respectful reminder sequence for people who agreed to marketing email. Suggest one checkout improvement. Do not send anything without approval." },
  acquisition: { title: "Lower customer acquisition cost", agents: ["boost", "tracker"], success: "Cost per sale falls", objective: "Compare campaign and advertising costs with the sales each produced. Recommend what to stop, keep and test next with specific budgets for the owner to set in the ad platform. Never spend money." },
  sales: { title: "Unblock the sales pipeline", agents: ["sales", "crm"], success: "More deals close as won", objective: "Review lost and stalled deals, group the reasons, and prepare follow-up notes and answers to the most common objection." },
  refunds: { title: "Reduce refunds and complaints", agents: ["support", "commerce"], success: "Refund rate falls", objective: "Group recent refunds and support tickets by cause and prepare fixes: clearer product facts, a help answer and any follow-up messages, as drafts." },
  stock: { title: "Bring sold-out items back", agents: ["commerce", "tracker"], success: "No item that sells is sold out", objective: "Review stock_to_reorder and sales_by_item, and prepare a buying list with quantities and reasons. Do not buy anything." },
  demand: { title: "Rebuild demand", agents: ["scout", "creative", "tracker"], success: "Revenue recovers to the previous level", objective: "Revenue fell compared with the previous 30 days. Establish whether traffic, conversion or order size caused it, then prepare a two-week recovery plan with draft content." },
};

type Rule = { id: string; area: string; title: string; metric: MetricKey; min: number; goodWhen: "high" | "low"; drop: number; floor?: number; ceil?: number; fix: string; unit: string };
const RULES: Rule[] = [
  { id: "demand", area: "Revenue", title: "Revenue trend", metric: "revenue", min: 5, goodWhen: "high", drop: 0.2, fix: "demand", unit: "sales" },
  { id: "conversion", area: "Conversion", title: "Clicks that become sales", metric: "conversion_rate", min: 200, goodWhen: "high", drop: 0.25, floor: 0.005, fix: "conversion", unit: "clicks" },
  { id: "average", area: "Pricing and offer", title: "Average sale value", metric: "average_order", min: 10, goodWhen: "high", drop: 0.15, fix: "average", unit: "sales" },
  { id: "repeat", area: "Retention", title: "Customers who buy again", metric: "repeat_rate", min: 20, goodWhen: "high", drop: 0.25, floor: 0.1, fix: "repeat", unit: "buyers" },
  { id: "carts", area: "Checkout", title: "Abandoned carts recovered", metric: "cart_recovery_rate", min: 10, goodWhen: "high", drop: 0.3, floor: 0.05, fix: "carts", unit: "carts" },
  { id: "sales", area: "Sales process", title: "Deals won", metric: "win_rate", min: 8, goodWhen: "high", drop: 0.25, floor: 0.2, fix: "sales", unit: "closed deals" },
  { id: "refunds", area: "Customer experience", title: "Refunds", metric: "refund_rate", min: 20, goodWhen: "low", drop: 0.5, ceil: 0.08, fix: "refunds", unit: "orders" },
];
const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;

export function judgeRule(r: Rule, cur: Period, prev: Period, currency: string | null): Check {
  const a = readMetric(cur, r.metric), b = readMetric(prev, r.metric);
  const value = fmtMetric(r.metric, a.value, currency), previous = fmtMetric(r.metric, b.value, currency);
  const limit = r.floor !== undefined ? `below ${+(r.floor * 100).toFixed(1)}%` : r.ceil !== undefined ? `above ${+(r.ceil * 100).toFixed(1)}%` : null;
  const rule = `Flags a ${r.goodWhen === "high" ? "fall" : "rise"} of ${pct(r.drop)}${limit ? ` or a level ${limit}` : ""}. Needs ${r.min}+ ${r.unit}.`;
  const base = { id: r.id, area: r.area, title: r.title, value, previous, sample: `${a.sample.toLocaleString("en-GB")} ${r.unit}`, rule, metric: r.metric, lossEstimate: null as number | null };
  // A collapse to few sales is itself the finding, so the revenue check looks at the larger of the two periods.
  const enough = r.id === "demand" ? Math.max(a.sample, b.sample) >= r.min : a.sample >= r.min;
  if (!enough || a.value === null) return { ...base, status: "no_data", finding: `Not enough data yet (${a.sample} of ${r.min} ${r.unit}).`, fix: null };
  const change = b.sample >= r.min && b.value ? (a.value - b.value) / b.value : null;
  const worse = change !== null && (r.goodWhen === "high" ? change <= -r.drop : change >= r.drop);
  const level = (r.floor !== undefined && a.value < r.floor) || (r.ceil !== undefined && a.value > r.ceil);
  if (!worse && !level) {
    const slip = change !== null && (r.goodWhen === "high" ? change <= -r.drop / 2 : change >= r.drop / 2);
    return { ...base, status: slip ? "watch" : "healthy", finding: change === null ? "Within the expected range. No earlier period to compare." : slip ? `Slipping: ${change < 0 ? "down" : "up"} ${pct(change)} on the previous 30 days.` : `Steady: ${change < 0 ? "down" : "up"} ${pct(change)}.`, fix: slip ? FIX[r.fix]! : null };
  }
  if (r.metric === "revenue" && b.value) base.lossEstimate = Math.max(0, b.value - a.value);
  if (r.metric === "conversion_rate" && worse && b.value) { const avg = readMetric(cur, "average_order").value; if (avg) base.lossEstimate = Math.round((b.value - a.value) * cur.clicks * avg); }
  if (r.metric === "average_order" && worse && b.value) base.lossEstimate = Math.round((b.value - a.value) * cur.sales);
  return { ...base, status: "problem", finding: worse ? `${change! < 0 ? "Down" : "Up"} ${pct(change!)} on the previous 30 days (${previous} to ${value}).` : `${value} is ${limit}.`, fix: FIX[r.fix]! };
}

export async function diagnose(workspaceId: string, now = new Date()) {
  const currency = await primaryCurrency(workspaceId);
  const day = 86400_000;
  const [cur, prev] = await Promise.all([periodStats(workspaceId, new Date(+now - 30 * day), now, currency), periodStats(workspaceId, new Date(+now - 60 * day), new Date(+now - 30 * day), currency)]);
  const checks = RULES.map((r) => judgeRule(r, cur, prev, currency));
  // Acquisition cost: recorded costs against attributed sales only.
  const spend = cur.costs + cur.adSpend;
  const base = { id: "acquisition", area: "Acquisition", title: "Cost to win a sale", metric: null, lossEstimate: null, rule: "Flags spending more to win a sale than the average sale is worth. Needs recorded costs and 5+ attributed sales." };
  const avg = readMetric(cur, "average_order").value;
  if (spend > 0 && cur.attributedSales >= 5 && avg) {
    const cost = spend / cur.attributedSales, bad = cost > avg, watch = !bad && cost > avg * 0.5;
    checks.push({ ...base, status: bad ? "problem" : watch ? "watch" : "healthy", value: money(cost, currency), previous: "—", sample: `${cur.attributedSales} attributed sales`, finding: bad ? `Each attributed sale costs ${money(cost, currency)}, more than the average sale of ${money(avg, currency)}.` : `Each attributed sale costs ${money(cost, currency)} against an average sale of ${money(avg, currency)}.`, fix: bad || watch ? FIX.acquisition! : null });
  } else checks.push({ ...base, status: "no_data", value: "—", previous: "—", sample: `${cur.attributedSales} attributed sales`, finding: spend > 0 ? "Not enough attributed sales yet." : "No marketing costs recorded. Add them in Attribution.", fix: null });
  // Sold out while people still want it. Only for businesses that keep stock in Torch.
  const st = (await q<{ items: number; selling: number; out: number; names: string[] }>(`WITH s AS (SELECT v.id, v.on_hand-v.reserved free, p.name || CASE WHEN v.name='' THEN '' ELSE ', ' || v.name END what, COALESCE((SELECT sum(i.quantity) FROM open_order_items i JOIN open_orders o ON o.id=i.order_id AND NOT o.test AND o.stock_state='taken' AND COALESCE(o.paid_at,o.delivered_at) > $2::timestamptz - interval '30 days' WHERE i.variant_id=v.id),0) sold FROM product_variants v JOIN products p ON p.id=v.product_id AND p.status='ACTIVE' WHERE v.workspace_id=$1 AND v.archived_at IS NULL)
      SELECT count(*)::int items, count(*) FILTER (WHERE sold>=3)::int selling, count(*) FILTER (WHERE sold>=3 AND free<=0)::int out, COALESCE((array_agg(what ORDER BY sold DESC) FILTER (WHERE sold>=3 AND free<=0))[1:3],'{}') names FROM s`, [workspaceId, now]))[0]!;
  if (st.items) checks.push({ id: "stock", area: "Stock", title: "Items that sell but are sold out", metric: null, lossEstimate: null, previous: "—", rule: "Flags items with 3 or more sold in 30 days and none left. Needs one such item.", sample: `${st.selling} selling items`, value: st.selling ? String(st.out) : "—", status: !st.selling ? "no_data" : st.out ? "problem" : "healthy", finding: !st.selling ? "No item has sold 3 times in 30 days yet." : st.out ? `Sold out: ${st.names.join("; ")}.` : "Everything that sells is available.", fix: st.out ? FIX.stock! : null });
  // Tickets describe causes that numbers cannot.
  const tickets = await q<{ n: number; subject: string }>(`SELECT count(*) OVER ()::int n, subject FROM support_tickets WHERE workspace_id=$1 AND created_at > $2::timestamptz - interval '30 days' ORDER BY created_at DESC LIMIT 3`, [workspaceId, now]);
  const order: Status[] = ["problem", "watch", "healthy", "no_data"];
  checks.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (b.lossEstimate ?? 0) - (a.lossEstimate ?? 0));
  return { currency, checks, tickets: { count: tickets[0]?.n ?? 0, recent: tickets.map((t) => t.subject) }, at: now };
}

/** Turns a diagnosis into a proposal the owner can approve; its metric is re-measured 14 days after approval. */
export async function prescribe(workspaceId: string, checkId: string) {
  const d = await diagnose(workspaceId);
  const c = d.checks.find((x) => x.id === checkId);
  if (!c?.fix) return null;
  return propose(workspaceId, {
    origin: "doctor", agent: "commander", kind: `doctor_${c.id}`, title: c.fix.title, discovered: `${c.title}: ${c.finding}`, prepared: `A mission for ${c.fix.agents.join(", ")}: ${c.fix.objective}`,
    why: c.lossEstimate ? `If the previous level had held, about ${money(c.lossEstimate, d.currency)} more would have been recorded in 30 days (an estimate, not a measured loss).` : c.rule,
    impact: `${c.fix.success}. Torch compares ${c.title.toLowerCase()} before and 14 days after.`, resources: "AI tokens only. No spending.", risks: "Other changes in the same period can also move this number.",
    evidence: [{ label: "Last 30 days", value: c.value, source: c.sample }, { label: "Previous 30 days", value: c.previous, source: "Recorded data" }], riskClass: "low",
    scores: { impact: c.status === "problem" ? 5 : 3, evidence: 4, cost: 5, difficulty: 3, risk: 5, speed: 3, alignment: 4 }, metric: c.metric, dedupeKey: `doctor:${c.id}`,
    action: { type: "mission", title: c.fix.title, objective: `${c.fix.objective}\n\nMeasured facts: ${c.title} is ${c.value} (previous 30 days: ${c.previous}).`, successMetrics: [c.fix.success], agents: c.fix.agents, maxTokens: 60000 },
  });
}
