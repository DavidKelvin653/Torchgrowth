import { APICallError, Output, RetryError, generateText, isStepCount, streamText, type ModelMessage, type ToolSet } from "ai";
import type { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { modelFor, type ProviderRow } from "./providers";

/**
 * Shared intelligence engine used by every agent. Deterministic safeguards around every model call:
 *  - budget reservation under a per-workspace advisory lock (no concurrent overspend),
 *  - owner-ordered providers; automatic fallback only to providers the owner explicitly allowed,
 *  - a usage ledger row for every call (tokens, owner-priced cost estimate, outcome).
 */
export type Tier = "light" | "strong";
export type EngineCall = {
  workspaceId: string;
  agent?: string;
  missionId?: string | null;
  purpose: string;
  tier: Tier;
  system: string;
  messages: ModelMessage[];
  tools?: ToolSet;
  maxSteps?: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
};
export type EngineUsage = { inputTokens: number; outputTokens: number; costUsd: number | null };
export type EngineResult = { text: string; providerId: string; providerLabel: string; model: string; usage: EngineUsage; steps: number; fellBack: boolean };

export type Budget = { daily_token_limit: number; monthly_token_limit: number; daily_cost_limit_usd: string | null; monthly_cost_limit_usd: string | null; max_output_tokens: number };

export async function getBudget(workspaceId: string): Promise<Budget> {
  await q(`INSERT INTO ai_budgets(workspace_id) VALUES ($1) ON CONFLICT DO NOTHING`, [workspaceId]);
  return (await q1<Budget>(`SELECT daily_token_limit, monthly_token_limit, daily_cost_limit_usd, monthly_cost_limit_usd, max_output_tokens FROM ai_budgets WHERE workspace_id=$1`, [workspaceId]))!;
}

/** Tokens/cost counted against budgets. In-flight calls count their reservation. Periods are UTC. */
export async function usageTotals(workspaceId: string, c?: Parameters<typeof q>[2]) {
  const r = await q1<{ day_tokens: string; month_tokens: string; day_cost: string | null; month_cost: string | null; unpriced: string }>(
    `SELECT COALESCE(SUM(CASE WHEN status='pending' THEN reserved_tokens ELSE input_tokens + output_tokens END) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),0) day_tokens,
            COALESCE(SUM(CASE WHEN status='pending' THEN reserved_tokens ELSE input_tokens + output_tokens END),0) month_tokens,
            SUM(cost_usd) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') day_cost,
            SUM(cost_usd) month_cost,
            COUNT(*) FILTER (WHERE status='ok' AND cost_usd IS NULL AND input_tokens + output_tokens > 0) unpriced
       FROM ai_usage WHERE workspace_id=$1 AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`, [workspaceId], c);
  return { dayTokens: Number(r!.day_tokens), monthTokens: Number(r!.month_tokens), dayCost: r!.day_cost === null ? 0 : Number(r!.day_cost), monthCost: r!.month_cost === null ? 0 : Number(r!.month_cost), unpricedCalls: Number(r!.unpriced) };
}

const estimateTokens = (system: string, messages: ModelMessage[]) => Math.ceil((system.length + JSON.stringify(messages).length) / 4);

async function reserve(call: EngineCall, p: ProviderRow, model: string, reserveTokens: number): Promise<number> {
  const budget = await getBudget(call.workspaceId);
  const blocked = await tx(async (c) => {
    await q(`SELECT pg_advisory_xact_lock(hashtext('ai_budget:' || $1::text))`, [call.workspaceId], c);
    const t = await usageTotals(call.workspaceId, c);
    if (t.dayTokens + reserveTokens > budget.daily_token_limit) return `Daily AI token budget reached (${t.dayTokens.toLocaleString("en-GB")} of ${budget.daily_token_limit.toLocaleString("en-GB")} used or reserved). Raise it in AI Engine settings or wait until midnight UTC.`;
    if (t.monthTokens + reserveTokens > budget.monthly_token_limit) return `Monthly AI token budget reached (${t.monthTokens.toLocaleString("en-GB")} of ${budget.monthly_token_limit.toLocaleString("en-GB")}).`;
    if (budget.daily_cost_limit_usd !== null && t.dayCost >= Number(budget.daily_cost_limit_usd)) return `Daily AI spending limit reached (estimated $${t.dayCost.toFixed(2)}).`;
    if (budget.monthly_cost_limit_usd !== null && t.monthCost >= Number(budget.monthly_cost_limit_usd)) return `Monthly AI spending limit reached (estimated $${t.monthCost.toFixed(2)}).`;
    const row = await q1<{ id: string }>(
      `INSERT INTO ai_usage(workspace_id, provider_id, provider_kind, model, agent, purpose, status, reserved_tokens, mission_id) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8) RETURNING id`,
      [call.workspaceId, p.id, p.kind, model, call.agent ?? null, call.purpose, reserveTokens, call.missionId ?? null], c);
    return Number(row!.id);
  });
  if (typeof blocked === "string") {
    await q(`INSERT INTO ai_usage(workspace_id, provider_id, provider_kind, model, agent, purpose, status, error, finished_at, mission_id) VALUES ($1,$2,$3,$4,$5,$6,'blocked',$7, now(),$8)`,
      [call.workspaceId, p.id, p.kind, model, call.agent ?? null, call.purpose, blocked, call.missionId ?? null]);
    throw new AppError("AI_BUDGET_EXCEEDED", blocked, 429);
  }
  return blocked;
}

export function costOf(p: Pick<ProviderRow, "is_paid" | "price_in_per_mtok" | "price_out_per_mtok">, input: number, output: number): number | null {
  if (!p.is_paid) return 0;
  if (p.price_in_per_mtok === null || p.price_out_per_mtok === null) return null;
  return (input * Number(p.price_in_per_mtok) + output * Number(p.price_out_per_mtok)) / 1_000_000;
}

async function finish(id: number, p: ProviderRow, status: "ok" | "error", input: number, output: number, error?: string) {
  const cost = status === "ok" || input + output > 0 ? costOf(p, input, output) : null;
  await q(`UPDATE ai_usage SET status=$2, input_tokens=$3, output_tokens=$4, cost_usd=$5, error=$6, reserved_tokens=0, finished_at=now() WHERE id=$1`,
    [id, status, input, output, cost, error?.slice(0, 500) ?? null]);
  return cost;
}

/** Owner-ordered providers: the preferred one first, then only those the owner allowed as automatic fallbacks. */
export async function providerChain(workspaceId: string): Promise<ProviderRow[]> {
  const rows = await q<ProviderRow>(`SELECT * FROM ai_providers WHERE workspace_id=$1 AND enabled ORDER BY priority, created_at`, [workspaceId]);
  if (!rows.length) throw new AppError("AI_NOT_CONFIGURED", "No AI provider is configured. Add your own API key or a local Ollama server in AI Engine settings; Torch Growth does not pay for AI usage.", 409);
  return [rows[0]!, ...rows.slice(1).filter((r) => r.fallback_allowed)];
}

/** Whether a failure should move on to the next authorized provider. */
function shouldFallBack(err: unknown) {
  const e = RetryError.isInstance(err) ? err.lastError : err;
  if (e instanceof AppError) return false; // budget, configuration
  if ((e as Error)?.name === "AbortError") return false;
  if (APICallError.isInstance(e)) return e.statusCode === undefined || e.statusCode >= 500 || [401, 403, 404, 408, 429].includes(e.statusCode);
  return true; // network errors, empty responses
}

function describe(err: unknown) {
  const e = RetryError.isInstance(err) ? err.lastError : err;
  if (APICallError.isInstance(e)) return `${e.statusCode ?? "network"}: ${e.message.slice(0, 200)}`;
  return ((e as Error)?.message ?? String(e)).slice(0, 200);
}

export function engineGenerate(call: EngineCall): Promise<EngineResult> {
  return generateWith(call);
}

/** Structured output (validated against the schema); used for plans, verdicts and memory extraction. */
export async function engineObject<T>(call: EngineCall, schema: z.ZodType<T>): Promise<EngineResult & { object: T }> {
  const r = await generateWith(call, schema);
  return r as EngineResult & { object: T };
}

async function generateWith(call: EngineCall, schema?: z.ZodType<unknown>): Promise<EngineResult & { object?: unknown }> {
  const chain = await providerChain(call.workspaceId);
  const budget = await getBudget(call.workspaceId);
  const maxOut = Math.min(call.maxOutputTokens ?? budget.max_output_tokens, budget.max_output_tokens);
  const steps = Math.min(Math.max(call.maxSteps ?? 1, 1), 8);
  const errors: string[] = [];
  for (const [i, p] of chain.entries()) {
    const model = call.tier === "strong" ? p.strong_model : p.light_model;
    const reserved = (estimateTokens(call.system, call.messages) + maxOut) * Math.min(steps, 3);
    const id = await reserve(call, p, model, reserved);
    try {
      const r = await generateText({
        model: modelFor(p, model), system: call.system, messages: call.messages, tools: call.tools,
        stopWhen: isStepCount(steps), maxOutputTokens: maxOut, maxRetries: 1, abortSignal: call.abortSignal, timeout: { totalMs: 120_000 },
        ...(schema ? { output: Output.object({ schema }) } : {}),
      });
      const input = r.totalUsage.inputTokens ?? 0;
      const output = r.totalUsage.outputTokens ?? 0;
      const cost = await finish(id, p, "ok", input, output);
      return { ...(schema ? { object: r.output } : {}), text: r.text, providerId: p.id, providerLabel: p.label, model, usage: { inputTokens: input, outputTokens: output, costUsd: cost }, steps: r.steps.length, fellBack: i > 0 };
    } catch (e) {
      await finish(id, p, "error", 0, 0, describe(e));
      errors.push(`${p.label}: ${describe(e)}`);
      log("warn", "ai provider call failed", { provider: p.kind, err: describe(e) });
      if (!shouldFallBack(e)) throw e instanceof AppError ? e : new AppError("AI_PROVIDER_FAILED", `${p.label} failed: ${describe(e)}`, 502);
    }
  }
  throw new AppError("AI_PROVIDER_FAILED", `All authorized AI providers failed. ${errors.join(" · ")}`, 502);
}

/**
 * Streaming variant (preferred provider only: a stream that has started cannot be switched to another provider).
 * Usage is recorded when the stream finishes or fails.
 */
export async function engineStream(call: EngineCall, hooks: { onDone?: (r: EngineResult) => Promise<void> | void; onFail?: (msg: string) => Promise<void> | void } = {}) {
  const [p] = await providerChain(call.workspaceId);
  const budget = await getBudget(call.workspaceId);
  const maxOut = Math.min(call.maxOutputTokens ?? budget.max_output_tokens, budget.max_output_tokens);
  const steps = Math.min(Math.max(call.maxSteps ?? 1, 1), 8);
  const model = call.tier === "strong" ? p!.strong_model : p!.light_model;
  const id = await reserve(call, p!, model, (estimateTokens(call.system, call.messages) + maxOut) * Math.min(steps, 3));
  let settled = false;
  return streamText({
    model: modelFor(p!, model), system: call.system, messages: call.messages, tools: call.tools,
    stopWhen: isStepCount(steps), maxOutputTokens: maxOut, maxRetries: 1, abortSignal: call.abortSignal, timeout: { totalMs: 180_000 },
    onFinish: async (e) => {
      if (settled) return;
      settled = true;
      const input = e.totalUsage.inputTokens ?? 0;
      const output = e.totalUsage.outputTokens ?? 0;
      const cost = await finish(id, p!, "ok", input, output);
      await hooks.onDone?.({ text: e.text, providerId: p!.id, providerLabel: p!.label, model, usage: { inputTokens: input, outputTokens: output, costUsd: cost }, steps: e.steps.length, fellBack: false });
    },
    onError: async ({ error }) => {
      if (settled) return;
      settled = true;
      await finish(id, p!, "error", 0, 0, describe(error));
      await hooks.onFail?.(`${p!.label} failed: ${describe(error)}`);
    },
  });
}

/** Usage for the AI Engine page: today and this month, by agent and model. */
export async function usageReport(workspaceId: string) {
  const totals = await usageTotals(workspaceId);
  const byAgent = await q<{ agent: string | null; model: string | null; calls: number; tokens: string; cost: string | null; errors: number; blocked: number }>(
    `SELECT agent, model, count(*)::int calls, COALESCE(SUM(input_tokens + output_tokens),0) tokens, SUM(cost_usd) cost,
            count(*) FILTER (WHERE status='error')::int errors, count(*) FILTER (WHERE status='blocked')::int blocked
       FROM ai_usage WHERE workspace_id=$1 AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
      GROUP BY agent, model ORDER BY tokens DESC LIMIT 50`, [workspaceId]);
  return { totals, budget: await getBudget(workspaceId), byAgent };
}
