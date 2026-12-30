import { q, q1 } from "@/lib/db";
import { getBudget, usageTotals } from "./engine";

/** Where AI money goes, in the owner's words. Read from the meter, so it is what really happened. */
export const JOBS = {
  chats: "Customer messages", voice: "Voice notes", arena: "Questions to agents", builder: "Building agents and workflows", workflows: "AI steps in workflows", missions: "Missions", content: "Websites and content", other: "Other",
} as const;
export type Job = keyof typeof JOBS;
/** Growth Studio finds and keeps attention; Business Studio serves customers and runs the shop. Commander and the builder work for both. */
export type Studio = "growth" | "business" | "both";
export const STUDIOS: Record<Studio, string> = { growth: "Growth Studio", business: "Business Studio", both: "For both" };
const GROWTH = new Set(["scout", "creative", "boost", "tracker", "publisher", "seo", "affiliate"]), BUSINESS = new Set(["crm", "sales", "mail", "whatsapp", "support", "commerce"]);
export function jobOf(purpose: string): Job {
  if (purpose === "prepare_chat") return "chats"; if (purpose === "voice_note") return "voice"; if (/^(builder_|agent_improve$)/.test(purpose) || purpose === "playground") return "builder"; if (purpose === "workflow") return "workflows";
  if (/^mission/.test(purpose)) return "missions"; if (purpose === "website_draft") return "content"; return ["chat", "team", "debate", "consult", "arena", "compression", "compare"].includes(purpose) ? "arena" : "other";
}
export function studioOf(purpose: string, agent: string | null): Studio {
  const j = jobOf(purpose); if (j === "chats" || j === "voice") return "business"; if (j === "content") return "growth"; if (j === "builder") return "both";
  return GROWTH.has(agent ?? "") ? "growth" : BUSINESS.has(agent ?? "") ? "business" : "both";
}
export type CostLine = { key: string; name: string; asks: number; tokens: number; cost: number; each: number };
const MONTH = `date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
const line = (key: string, name: string, l: { calls: number; tokens: number; cost: number }[]): CostLine => { const sum = (f: (x: (typeof l)[number]) => number) => l.reduce((n, x) => n + f(x), 0), asks = sum((x) => x.calls), cost = sum((x) => x.cost); return { key, name, asks, tokens: sum((x) => x.tokens), cost, each: asks ? cost / asks : 0 }; };
/** This month by job, by studio and by person, and what the month comes to at this pace. `asks` counts calls to a model, not questions. */
export async function costReport(workspaceId: string, now = new Date()) {
  const rows = (await q<{ purpose: string; agent: string | null; calls: number; tokens: string; cached: string; input: string; cost: string | null }>(`SELECT purpose, agent, count(*)::int calls, sum(input_tokens+output_tokens) tokens, sum(cached_tokens) cached, sum(input_tokens) input, sum(cost_usd) cost FROM ai_usage WHERE workspace_id=$1 AND status IN ('ok','error') AND created_at >= ${MONTH} GROUP BY 1,2`, [workspaceId])).map((r) => ({ ...r, tokens: Number(r.tokens), cost: Number(r.cost ?? 0) }));
  const group = <K extends string>(names: Record<K, string>, of: (r: (typeof rows)[number]) => K) => (Object.keys(names) as K[]).map((k) => line(k, names[k], rows.filter((r) => of(r) === k))).filter((x) => x.asks).sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
  const people = (await q<{ id: string | null; name: string | null; calls: number; tokens: string; cost: string | null }>(`SELECT u.user_id id, p.email AS name, count(*)::int calls, sum(u.input_tokens+u.output_tokens) tokens, sum(u.cost_usd) cost FROM ai_usage u LEFT JOIN users p ON p.id=u.user_id WHERE u.workspace_id=$1 AND u.status IN ('ok','error') AND u.created_at >= ${MONTH} GROUP BY 1,2 ORDER BY 5 DESC NULLS LAST, 4 DESC LIMIT 20`, [workspaceId])).map((p) => line(p.id ?? "torch", p.id ? p.name ?? "Someone who left" : "Torch by itself", [{ calls: p.calls, tokens: Number(p.tokens), cost: Number(p.cost ?? 0) }]));
  const [totals, budget] = await Promise.all([usageTotals(workspaceId), getBudget(workspaceId)]), first = await q1<{ at: Date | null }>(`SELECT min(created_at) at FROM ai_usage WHERE workspace_id=$1 AND created_at >= ${MONTH}`, [workspaceId]);
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1), since = Math.max(start, first?.at?.getTime() ?? now.getTime()), days = (now.getTime() - since) / 86400_000;
  const input = rows.reduce((n, r) => n + Number(r.input), 0), cached = rows.reduce((n, r) => n + Number(r.cached), 0);
  return { jobs: group(JOBS, (r) => jobOf(r.purpose)), studios: group(STUDIOS, (r) => studioOf(r.purpose, r.agent)), people, cost: totals.monthCost, limit: budget.monthly_cost_limit_usd === null ? null : Number(budget.monthly_cost_limit_usd), cachedShare: input ? cached / input : 0,
    /** Too early to say on the first days of use. */ pace: days >= 3 ? totals.monthCost + (totals.monthCost / days) * ((end - now.getTime()) / 86400_000) : null };
}
