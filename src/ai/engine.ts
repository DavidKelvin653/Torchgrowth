import { APICallError, Output, RetryError, generateText, isStepCount, streamText, type ModelMessage, type ToolSet } from "ai";
import type { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { modelFor, type ProviderRow } from "./providers";
import { classify, hasImages, route, type Candidate } from "./gateway";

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
  userId?: string | null;
  campaignId?: string | null;
  /** Explicit model (manual Arena choice or agent preference): `${providerId}:${modelId}`. */
  modelRef?: string | null;
  /** Use exactly the routed/selected model (no fallback), e.g. for model comparison. */
  noFallback?: boolean;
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
export type EngineResult = { text: string; providerId: string; providerLabel: string; model: string; modelRef?: string; builtin?: boolean; usage: EngineUsage; steps: number; fellBack: boolean };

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

/** Tokens a tool result can add to the next step (tool output is truncated to 8,000 characters + summary). */
export const TOOL_RESULT_TOKENS = 4500;
const IMAGE_TOKENS = 2000;

/** Upper-bound token count for text: ~2 characters per token for ASCII, ≥1 token per non-ASCII character. */
export function conservativeTokens(text: string) {
  let ascii = 0, other = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 2 + other * 1.5);
}

/**
 * Conservative reservation for a call of up to `steps` model steps. Every step re-sends the prompt plus all earlier
 * output and tool results, so input grows by (max output + one tool result) per step. Images count as a fixed amount.
 */
export function reservationFor(system: string, messages: ModelMessage[], tools: ToolSet | undefined, maxOut: number, steps: number) {
  let images = 0;
  const text = JSON.stringify(messages, (_k, v) => {
    if (v && typeof v === "object" && ((v as { type?: string }).type === "image" || (v as { type?: string }).type === "file")) { images++; return { type: "media" }; }
    return v;
  });
  const toolDefs = tools ? Object.keys(tools).length * 400 : 0;
  const base = conservativeTokens(system) + conservativeTokens(text) + images * IMAGE_TOKENS + toolDefs + 100;
  const growth = tools ? maxOut + TOOL_RESULT_TOKENS : maxOut;
  let input = 0;
  for (let s = 0; s < steps; s++) input += base + s * growth;
  return { input, output: maxOut * steps };
}

type Scope = { label: string; where: string; params: unknown[]; dailyTokens: number | null; monthlyTokens: number | null; dailyCost: number | null; monthlyCost: number | null };

async function scopeUsage(where: string, params: unknown[], c: Parameters<typeof q>[2]) {
  const r = await q1<{ dt: string; mt: string; dc: string; mc: string }>(
    `SELECT COALESCE(SUM(CASE WHEN status='pending' THEN reserved_tokens ELSE input_tokens + output_tokens END) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),0) dt,
            COALESCE(SUM(CASE WHEN status='pending' THEN reserved_tokens ELSE input_tokens + output_tokens END),0) mt,
            COALESCE(SUM(CASE WHEN status='pending' THEN reserved_cost_usd ELSE COALESCE(cost_usd,0) END) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),0) dc,
            COALESCE(SUM(CASE WHEN status='pending' THEN reserved_cost_usd ELSE COALESCE(cost_usd,0) END),0) mc
       FROM ai_usage WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND ${where}`, params, c);
  return { dayTokens: Number(r!.dt), monthTokens: Number(r!.mt), dayCost: Number(r!.dc), monthCost: Number(r!.mc) };
}

async function applicableScopes(call: EngineCall, p: ProviderRow, budget: Budget, c: Parameters<typeof q>[2]): Promise<Scope[]> {
  const scopes: Scope[] = [{ label: "This workspace's", where: "workspace_id=$1", params: [call.workspaceId], dailyTokens: budget.daily_token_limit, monthlyTokens: Number(budget.monthly_token_limit),
    dailyCost: budget.daily_cost_limit_usd === null ? null : Number(budget.daily_cost_limit_usd), monthlyCost: budget.monthly_cost_limit_usd === null ? null : Number(budget.monthly_cost_limit_usd) }];
  const limits = await q<{ scope: string; scope_key: string; daily_tokens: string | null; monthly_tokens: string | null; daily_cost_usd: string | null; monthly_cost_usd: string | null }>(
    `SELECT scope, scope_key, daily_tokens, monthly_tokens, daily_cost_usd, monthly_cost_usd FROM ai_limits
      WHERE scope='global' OR (workspace_id=$1 AND ((scope='user' AND scope_key=$2) OR (scope='agent' AND scope_key=$3) OR (scope='mission' AND scope_key=$4) OR (scope='campaign' AND scope_key=$5) OR (scope='provider' AND scope_key=$6)))`,
    [call.workspaceId, call.userId ?? "", call.agent ?? "", call.missionId ?? "", call.campaignId ?? "", p.id], c);
  const n = (v: string | null) => (v === null ? null : Number(v));
  for (const l of limits) {
    const map: Record<string, [string, string, unknown[]]> = {
      global: ["The installation-wide", "true", []], user: ["Your user", "workspace_id=$1 AND user_id=$2", [call.workspaceId, call.userId]],
      agent: [`${call.agent ?? "Agent"}'s`, "workspace_id=$1 AND agent=$2", [call.workspaceId, call.agent]], mission: ["This mission's", "mission_id=$1", [call.missionId]],
      campaign: ["This campaign's", "campaign_id=$1", [call.campaignId]], provider: [`${p.label}'s`, "provider_id=$1", [p.id]],
    };
    const [label, where, params] = map[l.scope]!;
    scopes.push({ label, where, params, dailyTokens: n(l.daily_tokens), monthlyTokens: n(l.monthly_tokens), dailyCost: n(l.daily_cost_usd), monthlyCost: n(l.monthly_cost_usd) });
  }
  return scopes;
}

type Reservation = { id: number; input: number; output: number };

/**
 * Atomic reservation: under an installation-wide advisory lock, every applicable scope is checked against
 * used + in-flight reservations + this call's conservative maximum (tokens and cost). Paid models without
 * prices are refused (cost cannot be bounded).
 */
async function reserve(call: EngineCall, p: ProviderRow, model: string, est: { input: number; output: number; /** Known in advance, for work that is not priced per token. */ cost?: number }): Promise<Reservation> {
  const budget = await getBudget(call.workspaceId);
  const tokens = est.input + est.output;
  const cost = est.cost ?? costOf(p, est.input, est.output);
  const record = async (status: "blocked", error: string) => {
    await q(`INSERT INTO ai_usage(workspace_id, provider_id, provider_kind, model, agent, purpose, status, error, finished_at, mission_id, user_id, campaign_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now(),$9,$10,$11)`,
      [call.workspaceId, p.id, p.kind, model, call.agent ?? null, call.purpose, status, error, call.missionId ?? null, call.userId ?? null, call.campaignId ?? null]);
  };
  if (cost === null) {
    const msg = `${p.label} is marked as paid but has no per-token prices, so the cost of this request cannot be bounded. Add prices in AI Engine settings.`;
    await record("blocked", msg);
    throw new AppError("AI_COST_UNKNOWN", msg, 409);
  }
  const blocked = await tx(async (c) => {
    await q(`SELECT pg_advisory_xact_lock(hashtext('ai_budget_global'))`, [], c);
    for (const sc of await applicableScopes(call, p, budget, c)) {
      const u = await scopeUsage(sc.where, sc.params, c);
      if (sc.dailyTokens !== null && u.dayTokens + tokens > sc.dailyTokens) return `${sc.label} daily AI token limit would be exceeded (${u.dayTokens.toLocaleString("en-GB")} used or reserved, this request may need up to ${tokens.toLocaleString("en-GB")}, limit ${sc.dailyTokens.toLocaleString("en-GB")}).`;
      if (sc.monthlyTokens !== null && u.monthTokens + tokens > sc.monthlyTokens) return `${sc.label} monthly AI token limit would be exceeded (${u.monthTokens.toLocaleString("en-GB")} of ${sc.monthlyTokens.toLocaleString("en-GB")}).`;
      if (sc.dailyCost !== null && u.dayCost + cost > sc.dailyCost) return `${sc.label} daily AI spending limit would be exceeded (estimated $${u.dayCost.toFixed(4)} + up to $${cost.toFixed(4)} > $${sc.dailyCost.toFixed(2)}).`;
      if (sc.monthlyCost !== null && u.monthCost + cost > sc.monthlyCost) return `${sc.label} monthly AI spending limit would be exceeded (estimated $${u.monthCost.toFixed(4)} + up to $${cost.toFixed(4)} > $${sc.monthlyCost.toFixed(2)}).`;
    }
    const row = await q1<{ id: string }>(
      `INSERT INTO ai_usage(workspace_id, provider_id, provider_kind, model, agent, purpose, status, reserved_tokens, reserved_input, reserved_output, reserved_cost_usd, mission_id, user_id, campaign_id)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [call.workspaceId, p.id, p.kind, model, call.agent ?? null, call.purpose, tokens, est.input, est.output, cost, call.missionId ?? null, call.userId ?? null, call.campaignId ?? null], c);
    return Number(row!.id);
  });
  if (typeof blocked === "string") {
    await record("blocked", blocked);
    throw new AppError("AI_BUDGET_EXCEEDED", blocked, 429);
  }
  return { id: blocked, ...est };
}

export function costOf(p: Pick<ProviderRow, "is_paid" | "price_in_per_mtok" | "price_out_per_mtok">, input: number, output: number): number | null {
  if (!p.is_paid) return 0;
  if (p.price_in_per_mtok === null || p.price_out_per_mtok === null) return null;
  return (input * Number(p.price_in_per_mtok) + output * Number(p.price_out_per_mtok)) / 1_000_000;
}

/**
 * Records actual usage. Usage above the reservation means the provider ignored the requested output limit or reported
 * more than any request could need: the provider is suspended (no further requests) and the owner is alerted.
 */
async function finish(r: Reservation, p: ProviderRow, workspaceId: string, status: "ok" | "error", input: number, output: number, error?: string) {
  const cost = status === "ok" || input + output > 0 ? costOf(p, input, output) : null;
  await q(`UPDATE ai_usage SET status=$2, input_tokens=$3, output_tokens=$4, cost_usd=$5, error=$6, reserved_tokens=0, reserved_input=0, reserved_output=0, reserved_cost_usd=0, finished_at=now() WHERE id=$1`,
    [r.id, status, input, output, cost, error?.slice(0, 500) ?? null]);
  if (input > r.input || output > r.output) {
    const reason = `Reported usage (${input} input / ${output} output tokens) exceeded the maximum reserved for the request (${r.input} / ${r.output}).`;
    await q(`UPDATE ai_providers SET enabled=false, suspended_at=now(), suspended_reason=$2, updated_at=now() WHERE id=$1`, [p.id, reason]);
    await q(`INSERT INTO audit_events(workspace_id, actor, action, entity_type, entity_id, metadata) VALUES ($1,'system:guardian','ai_provider.suspended','ai_provider',$2,$3)`, [workspaceId, p.id, JSON.stringify({ input, output, reservedInput: r.input, reservedOutput: r.output })]);
    await q(`INSERT INTO notifications(workspace_id, severity, kind, message, entity_type, entity_id) VALUES ($1,'danger','ai_provider_suspended',$2,'ai_provider',$3)`,
      [workspaceId, `${p.label} was suspended: ${reason} Check the provider before turning it back on.`, p.id]);
    log("warn", "ai provider suspended for unexpected usage", { provider: p.kind, input, output, reservedInput: r.input, reservedOutput: r.output });
  }
  return cost;
}

/** Speech is priced per minute, not per token. It counts towards the same spending limits, and is reserved before it starts. */
export async function meterAudio<T>(o: { workspaceId: string; provider: ProviderRow; model: string; cost: number; /** The provider refused, so nothing was used. Any other failure counts as paid. */ isFree: (e: unknown) => boolean }, run: () => Promise<T>): Promise<T> {
  const r = await reserve({ workspaceId: o.workspaceId, purpose: "voice_note", tier: "light", system: "", messages: [] }, o.provider, o.model, { input: 0, output: 0, cost: o.cost });
  const done = async (status: "ok" | "error", error?: string, free = false) => { await finish(r, o.provider, o.workspaceId, status, 0, 0, error); await q(`UPDATE ai_usage SET cost_usd=$2 WHERE id=$1`, [r.id, free ? 0 : o.cost]); };
  try { const v = await run(); await done("ok"); return v; } catch (e) { await done("error", describe(e), o.isFree(e)); throw e; }
}

/** Releases reservations left by a process that stopped mid-call (spending reconciliation). */
export async function releaseStaleReservations(minutes = 30) {
  const r = await q(`UPDATE ai_usage SET status='error', error='Reservation released: the call did not finish (process stopped)', reserved_tokens=0, reserved_input=0, reserved_output=0, reserved_cost_usd=0, finished_at=now()
     WHERE status='pending' AND created_at < now() - make_interval(mins => $1) RETURNING id`, [minutes]);
  return r.length;
}

/** Gateway routing: needs (tier, tools, images, structured output) → ordered authorised candidates. */
async function candidatesFor(call: EngineCall, structured: boolean): Promise<Candidate[]> {
  const toolCount = call.tools ? Object.keys(call.tools).length : 0;
  const tier = classify({ purpose: call.purpose, tierHint: call.tier, promptTokens: conservativeTokens(call.system) + conservativeTokens(JSON.stringify(call.messages).slice(0, 200_000)), toolCount });
  return route(call.workspaceId, { tier, tools: toolCount > 0, vision: hasImages(call.messages), structured }, call.modelRef);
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

/**
 * Per-step ledger: before every model step the exact messages for that step are reserved (prompt upper bound +
 * max output) under the global lock; after the step its reported usage is recorded and checked.
 */
function stepLedger(call: EngineCall, p: ProviderRow, model: string, maxOut: number) {
  let open: Reservation | null = null;
  const totals = { inputTokens: 0, outputTokens: 0, costUsd: 0 as number | null, steps: 0 };
  return {
    totals,
    async begin(messages: ModelMessage[]) {
      if (open) await finish(open, p, call.workspaceId, "error", 0, 0, "Step ended without usage");
      open = await reserve(call, p, model, reservationFor(call.system, messages, call.tools, maxOut, 1));
    },
    async end(input: number, output: number) {
      if (!open) return;
      const cost = await finish(open, p, call.workspaceId, "ok", input, output);
      open = null;
      totals.inputTokens += input;
      totals.outputTokens += output;
      totals.steps++;
      totals.costUsd = totals.costUsd === null || cost === null ? null : totals.costUsd + cost;
    },
    async fail(message: string) {
      if (open) await finish(open, p, call.workspaceId, "error", 0, 0, message);
      open = null;
    },
  };
}

const appErrorOf = (e: unknown): AppError | null =>
  e instanceof AppError ? e : (e as { cause?: unknown })?.cause instanceof AppError ? ((e as { cause: AppError }).cause) : null;

async function generateWith(call: EngineCall, schema?: z.ZodType<unknown>): Promise<EngineResult & { object?: unknown }> {
  const routed = await candidatesFor(call, Boolean(schema));
  const chain = call.noFallback ? routed.slice(0, 1) : routed;
  const budget = await getBudget(call.workspaceId);
  const maxOut = Math.min(call.maxOutputTokens ?? budget.max_output_tokens, budget.max_output_tokens);
  const steps = Math.min(Math.max(call.maxSteps ?? 1, 1), 8);
  const errors: string[] = [];
  const downProviders = new Set<string>();
  for (const [i, cand] of chain.entries()) {
    if (downProviders.has(cand.provider.id)) continue; // provider-level failure: its other models would fail too
    const p = cand.provider;
    const model = cand.model;
    const ledger = stepLedger(call, p, model, maxOut);
    try {
      const r = await generateText({
        model: modelFor(p, model), system: call.system, messages: call.messages, tools: call.tools,
        stopWhen: isStepCount(steps), maxOutputTokens: maxOut, maxRetries: 1, abortSignal: call.abortSignal, timeout: { totalMs: 120_000 },
        prepareStep: async ({ messages }) => { await ledger.begin(messages); return {}; },
        onStepFinish: async (st) => { await ledger.end(st.usage.inputTokens ?? 0, st.usage.outputTokens ?? 0); },
        ...(schema ? { output: Output.object({ schema }) } : {}),
      });
      const t = ledger.totals;
      return { ...(schema ? { object: r.output } : {}), text: r.text, providerId: p.id, providerLabel: p.label, model, modelRef: cand.ref, builtin: cand.builtin, usage: { inputTokens: t.inputTokens, outputTokens: t.outputTokens, costUsd: t.costUsd }, steps: r.steps.length, fellBack: i > 0 };
    } catch (e) {
      await ledger.fail(describe(e));
      const app = appErrorOf(e);
      if (app) throw app; // budget, configuration: never retried elsewhere
      errors.push(`${p.label}: ${describe(e)}`);
      const inner = RetryError.isInstance(e) ? e.lastError : e;
      if (!(APICallError.isInstance(inner) && inner.statusCode === 404)) downProviders.add(p.id);
      log("warn", "ai provider call failed", { provider: p.kind, err: describe(e) });
      // Never fall back once a step completed: its tool calls may already have acted.
      if (ledger.totals.steps > 0 || !shouldFallBack(e)) throw new AppError("AI_PROVIDER_FAILED", `${p.label} failed: ${describe(e)}`, 502);
    }
  }
  throw new AppError("AI_PROVIDER_FAILED", `All authorized AI providers failed. ${errors.join(" · ")}`, 502);
}

/**
 * Streaming variant (preferred provider only: a stream that has started cannot be switched to another provider).
 * Usage is reserved and recorded per step, like engineGenerate.
 */
export async function engineStream(call: EngineCall, hooks: { onDone?: (r: EngineResult) => Promise<void> | void; onFail?: (msg: string) => Promise<void> | void } = {}) {
  const [cand] = await candidatesFor(call, false);
  const p = cand!.provider;
  const budget = await getBudget(call.workspaceId);
  const maxOut = Math.min(call.maxOutputTokens ?? budget.max_output_tokens, budget.max_output_tokens);
  const steps = Math.min(Math.max(call.maxSteps ?? 1, 1), 8);
  const model = cand!.model;
  const ledger = stepLedger(call, p!, model, maxOut);
  // Fail fast (before the HTTP stream starts) when even the first step cannot be afforded.
  await ledger.begin(call.messages);
  let first = true;
  let settled = false;
  return streamText({
    model: modelFor(p!, model), system: call.system, messages: call.messages, tools: call.tools,
    stopWhen: isStepCount(steps), maxOutputTokens: maxOut, maxRetries: 1, abortSignal: call.abortSignal, timeout: { totalMs: 180_000 },
    prepareStep: async ({ messages }) => {
      if (first) { first = false; return {}; } // reserved above
      await ledger.begin(messages);
      return {};
    },
    onStepFinish: async (st) => { await ledger.end(st.usage.inputTokens ?? 0, st.usage.outputTokens ?? 0); },
    onFinish: async (e) => {
      if (settled) return;
      settled = true;
      const t = ledger.totals;
      await hooks.onDone?.({ text: e.text, providerId: p!.id, providerLabel: p!.label, model, modelRef: cand!.ref, builtin: cand!.builtin, usage: { inputTokens: t.inputTokens, outputTokens: t.outputTokens, costUsd: t.costUsd }, steps: e.steps.length, fellBack: false });
    },
    onError: async ({ error }) => {
      if (settled) return;
      settled = true;
      await ledger.fail(describe(error));
      const app = appErrorOf(error);
      await hooks.onFail?.(app ? app.message : `${p!.label} failed: ${describe(error)}`);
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
