import { DateTime } from "luxon";
import { q, q1 } from "@/lib/db";
import { notify } from "@/lib/audit";
import { log } from "@/lib/log";
import { diagnose } from "./doctor";
import { periodStats, primaryCurrency } from "./metrics";
import { show } from "@/lib/minor";
import { moneyFinder } from "./money-finder";
import { moneySummary, toReview } from "@/payments/records";
import { recovered } from "./recovery";
import { weekOf, type Week } from "./week";

export type Briefing = { period: "daily" | "weekly"; from: string; to: string; currency: string | null; revenue: { now: number; before: number }; sales: { now: number; before: number }; leads: { now: number; before: number }; attributed: number; headline: string;
  risks: { title: string; detail: string; href: string }[]; finished: { title: string; outcome: string | null; id: string }[]; active: { id: string; title: string; done: number; total: number; blocked: string | null }[]; upcoming: { at: string; what: string; href: string }[]; agentCostUsd: number; agentTokens: number;
  /** Missing in briefings saved before invoices existed. Test and simulated records are never counted. */
  money?: { confirmed: string[]; owed: string[]; late: string[]; review: number; waiting: number; afterFollowUp?: string[] }; best?: { title: string; detail: string; amount: string | null } | null;
  /** Only in weekly briefings, and missing in older ones. */ week?: Week };

const total = (rows: { currency: string; net: string }[]) => [...rows.reduce((m, r) => m.set(r.currency, (m.get(r.currency) ?? 0) + Number(r.net)), new Map<string, number>())].map(([c, n]) => show(n, c));
async function moneyNow(workspaceId: string, from: Date, to: Date): Promise<Briefing["money"]> {
  const [paid, sum, review, waiting, back] = await Promise.all([
    q<{ currency: string; n: string }>(`SELECT p.currency, sum(p.amount-p.refunded)::text n FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND p.status='confirmed' AND p.mode<>'test' AND COALESCE(NOT i.test, true) AND p.paid_at >= $2 AND p.paid_at < $3 GROUP BY 1 HAVING sum(p.amount-p.refunded) > 0 ORDER BY sum(p.amount-p.refunded) DESC`, [workspaceId, from, to]),
    moneySummary(workspaceId), toReview(workspaceId),
    q1<{ n: number }>(`SELECT count(*)::int n FROM inbox_threads t WHERE t.workspace_id=$1 AND t.status<>'closed' AND t.waiting_since IS NOT NULL AND NOT COALESCE((SELECT m.simulated FROM inbox_messages m WHERE m.thread_id=t.id AND m.direction='in' ORDER BY m.at DESC LIMIT 1), false)`, [workspaceId]),
    recovered(workspaceId, from),
  ]);
  const late = sum.debt.map((d) => ({ currency: d.currency, n: Number(d.total) - Number(d.not_due) })).filter((d) => d.n > 0);
  return { confirmed: paid.map((p) => show(p.n, p.currency)), owed: sum.debt.map((d) => show(d.total, d.currency)), late: late.map((d) => show(d.n, d.currency)), review: review.filter((p) => p.mode !== "test").length, waiting: waiting!.n, afterFollowUp: total(back.rows.filter((r) => r.paid_at < to)) };
}

/** Built only from recorded data, with no model call, so it costs nothing and cannot invent anything. */
export async function buildBriefing(workspaceId: string, tz: string, period: "daily" | "weekly", localDate: string): Promise<Briefing> {
  const end = DateTime.fromISO(localDate, { zone: tz }).startOf("day"), days = period === "daily" ? 1 : 7, start = end.minus({ days });
  const [from, to, prev] = [start.toJSDate(), end.toJSDate(), start.minus({ days }).toJSDate()];
  const currency = await primaryCurrency(workspaceId);
  const [a, b, dx, finished, active, posts, launches, findings, usage, moneyLine, [best], week] = await Promise.all([
    periodStats(workspaceId, from, to, currency), periodStats(workspaceId, prev, from, currency), diagnose(workspaceId, to),
    q<{ id: string; title: string; outcome: string | null }>(`SELECT id, title, left(outcome, 220) outcome FROM missions WHERE workspace_id=$1 AND status='completed' AND updated_at >= $2 AND updated_at < $3 ORDER BY updated_at DESC LIMIT 5`, [workspaceId, from, to]),
    q<{ id: string; title: string; done: number; total: number; blocked: string | null }>(`SELECT m.id, m.title, count(t.id) FILTER (WHERE t.status='done')::int done, count(t.id)::int total, m.last_error blocked FROM missions m LEFT JOIN mission_tasks t ON t.mission_id=m.id AND t.run_no=m.run_no WHERE m.workspace_id=$1 AND m.status IN ('planning','active','paused') GROUP BY m.id ORDER BY m.updated_at DESC LIMIT 6`, [workspaceId]),
    q<{ id: string; at: Date; caption: string }>(`SELECT p.id, p.scheduled_at at, left(r.caption, 80) caption FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND p.status='SCHEDULED' AND p.scheduled_at >= $2 AND p.scheduled_at < $2::timestamptz + make_interval(days => $3) ORDER BY p.scheduled_at LIMIT 5`, [workspaceId, to, days]),
    q<{ id: string; at: Date; name: string }>(`SELECT id, launch_at at, name FROM launches WHERE workspace_id=$1 AND status='planning' AND launch_at >= $2 AND launch_at < $2::timestamptz + interval '14 days' ORDER BY launch_at LIMIT 3`, [workspaceId, to]),
    q<{ title: string; detail: string }>(`SELECT title, left(COALESCE(detail,''),160) detail FROM bot_findings WHERE workspace_id=$1 AND status='open' AND severity='danger' ORDER BY updated_at DESC LIMIT 3`, [workspaceId]),
    q1<{ cost: string; tokens: string }>(`SELECT COALESCE(sum(cost_usd),0)::text AS cost, COALESCE(sum(input_tokens+output_tokens),0)::text tokens FROM ai_usage WHERE workspace_id=$1 AND created_at >= $2 AND created_at < $3`, [workspaceId, from, to]),
    moneyNow(workspaceId, from, to), moneyFinder(workspaceId, 1), period === "weekly" ? weekOf(workspaceId, from, to) : undefined,
  ]);
  const word = period === "daily" ? "Yesterday" : "Last week", than = period === "daily" ? "the day before" : "the week before";
  // A part payment is not a sale yet, but a week in which only deposits came in must not read as a week without money.
  const headline = a.sales === 0 && b.sales === 0 && moneyLine!.confirmed.length ? `${word}: ${moneyLine!.confirmed.join(" + ")} received from customers.` : a.sales === 0 && b.sales === 0 ? `${word}: no sales recorded${a.leads ? `, ${a.leads} new lead${a.leads === 1 ? "" : "s"}` : ""}.` : b.revenue === 0 ? `${word}: ${a.sales} sale${a.sales === 1 ? "" : "s"}.` : a.revenue === b.revenue ? `${word}: revenue matched ${than}.` : `${word}: revenue ${a.revenue > b.revenue ? "rose" : "fell"} ${Math.round(Math.abs((a.revenue - b.revenue) / b.revenue) * 100)}% on ${than}.`;
  return { period, from: start.toISODate()!, to: end.minus({ days: 1 }).toISODate()!, currency, revenue: { now: a.revenue, before: b.revenue }, sales: { now: a.sales, before: b.sales }, leads: { now: a.leads, before: b.leads }, attributed: a.attributedRevenue, headline,
    risks: [...dx.checks.filter((c) => c.status === "problem").slice(0, 3).map((c) => ({ title: c.title, detail: c.finding, href: "/doctor" })), ...findings.map((f) => ({ title: f.title, detail: f.detail, href: "/bots" }))].slice(0, 4),
    finished, active, upcoming: [...posts.map((p) => ({ at: p.at.toISOString(), what: p.caption, href: `/posts/${p.id}` })), ...launches.map((l) => ({ at: l.at.toISOString(), what: `Launch: ${l.name}`, href: `/launches?l=${l.id}` }))].sort((x, y) => x.at.localeCompare(y.at)).slice(0, 6),
    agentCostUsd: Number(usage?.cost ?? 0), agentTokens: Number(usage?.tokens ?? 0), money: moneyLine, best: best ? { title: best.title, detail: best.detail, amount: best.amount } : null, week };
}

export async function saveBriefing(workspaceId: string, tz: string, period: "daily" | "weekly", localDate: string) {
  const data = await buildBriefing(workspaceId, tz, period, localDate);
  const r = await q1<{ created: boolean }>(`INSERT INTO briefings(workspace_id, period, local_date, data) VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id, period, local_date) DO UPDATE SET data=EXCLUDED.data RETURNING (xmax = 0) created`, [workspaceId, period, localDate, JSON.stringify(data)]);
  return { data, created: r!.created };
}

/** Hourly: at each brand's chosen local hour, daily briefings, and one weekly from Monday on. Later hours and days catch up after downtime. */
export async function briefingTick(now = new Date()) {
  let n = 0;
  for (const w of await q<{ id: string; timezone: string; created_at: Date; daily: boolean; weekly: boolean; hour: number }>(`SELECT w.id, w.timezone, w.created_at, COALESCE(s.daily,true) daily, COALESCE(s.weekly,true) weekly, COALESCE(s.hour,7) AS hour FROM workspaces w LEFT JOIN briefing_settings s ON s.workspace_id=w.id WHERE w.status='ACTIVE'`)) {
    const local = DateTime.fromJSDate(now, { zone: w.timezone });
    if (local.hour < w.hour) continue;
    // A brand that started after Monday has no finished week yet.
    const monday = local.startOf("week"), week = w.weekly && (local.weekday === 1 || w.created_at < monday.toJSDate());
    for (const period of [...(w.daily ? ["daily" as const] : []), ...(week ? ["weekly" as const] : [])]) {
      const date = (period === "weekly" ? monday : local).toISODate()!;
      if (await q1(`SELECT 1 FROM briefings WHERE workspace_id=$1 AND period=$2 AND local_date=$3`, [w.id, period, date])) continue;
      try { const b = await saveBriefing(w.id, w.timezone, period, date); n++; await notify({ workspaceId: w.id, severity: "info", kind: "briefing", message: `${period === "daily" ? "Morning" : "Weekly"} briefing: ${b.data.headline}${b.data.week?.missing[0] ? ` Customers want: ${b.data.week.missing[0].text}.` : ""}${b.data.best ? ` Best next step: ${b.data.best.title}${b.data.best.amount ? ` (${b.data.best.amount})` : ""}.` : ""}` }); }
      catch (e) { log("warn", "briefing failed", { workspaceId: w.id, err: (e as Error).message }); }
    }
  }
  return n;
}
