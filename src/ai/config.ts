import { assertAiAddress } from "@/lib/tenancy";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { AGENT_KEYS } from "@/agents/registry";
import { PROVIDER_KINDS, PROVIDER_META, checkBaseUrl, checkProviderRow, keyAad, type ProviderRow } from "./providers";

const model = z.string().trim().min(1).max(120).regex(/^[\w.:/@+-]+$/, "Model IDs contain letters, numbers and . : / @ + - _ only");
const price = z.number().min(0).max(10000).nullable();

export const ProviderCreate = z.object({
  kind: z.enum(PROVIDER_KINDS),
  label: z.string().trim().min(1).max(60),
  baseUrl: z.string().trim().max(300).nullable().optional(),
  apiKey: z.string().trim().max(500).optional(),
  lightModel: model,
  strongModel: model,
  isPaid: z.boolean(),
  priority: z.number().int().min(0).max(1000).default(100),
  fallbackAllowed: z.boolean().default(false),
  priceInPerMTok: price.optional(),
  priceOutPerMTok: price.optional(),
}).strict();

export const ProviderPatch = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  baseUrl: z.string().trim().max(300).nullable().optional(),
  apiKey: z.string().trim().max(500).optional(),
  lightModel: model.optional(),
  strongModel: model.optional(),
  isPaid: z.boolean().optional(),
  priority: z.number().int().min(0).max(1000).optional(),
  fallbackAllowed: z.boolean().optional(),
  enabled: z.boolean().optional(),
  priceInPerMTok: price.optional(),
  priceOutPerMTok: price.optional(),
}).strict();

export const BudgetPatch = z.object({
  dailyTokenLimit: z.number().int().min(0).max(100_000_000),
  monthlyTokenLimit: z.number().int().min(0).max(3_000_000_000),
  dailyCostLimitUsd: z.number().min(0).max(100000).nullable(),
  monthlyCostLimitUsd: z.number().min(0).max(1000000).nullable(),
  maxOutputTokens: z.number().int().min(64).max(16000),
}).strict();

export const AgentSettingPatch = z.object({ enabled: z.boolean().optional(), tierOverride: z.enum(["light", "strong"]).nullable().optional(), dailyActionLimit: z.number().int().min(0).max(1000).optional() }).strict();

/** Public shape: never includes the key, only whether one is stored. */
export type ProviderView = Omit<ProviderRow, "api_key_ciphertext" | "workspace_id"> & { has_key: boolean };
export async function listProviders(workspaceId: string): Promise<ProviderView[]> {
  const rows = await q<ProviderRow>(`SELECT * FROM ai_providers WHERE workspace_id=$1 ORDER BY priority, created_at`, [workspaceId]);
  return rows.map(({ api_key_ciphertext, workspace_id: _ws, ...r }) => ({ ...r, has_key: Boolean(api_key_ciphertext) }));
}

export async function createProvider(workspaceId: string, userId: string, raw: unknown) {
  const b = ProviderCreate.parse(raw);
  await assertAiAddress(userId, b.kind, Boolean(b.baseUrl));
  const baseUrl = checkBaseUrl(b.kind, b.baseUrl);
  if (PROVIDER_META[b.kind].needsKey && !b.apiKey) throw new AppError("AI_KEY_REQUIRED", `${PROVIDER_META[b.kind].label} needs an API key`, 422);
  return tx(async (c) => {
    const row = await q1<{ id: string }>(
      `INSERT INTO ai_providers(workspace_id, kind, label, base_url, light_model, strong_model, is_paid, priority, fallback_allowed, price_in_per_mtok, price_out_per_mtok)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [workspaceId, b.kind, b.label, baseUrl, b.lightModel, b.strongModel, b.isPaid, b.priority, b.fallbackAllowed, b.priceInPerMTok ?? null, b.priceOutPerMTok ?? null], c).catch((e: { code?: string }) => {
      if (e.code === "23505") throw new AppError("AI_LABEL_TAKEN", "A provider with this name already exists", 409);
      throw e;
    });
    if (b.apiKey) {
      const enc = encryptSecret(b.apiKey, keyAad(row!.id));
      await q(`UPDATE ai_providers SET api_key_ciphertext=$2, key_version=$3 WHERE id=$1`, [row!.id, enc.ciphertext, enc.keyVersion], c);
    }
    await audit({ workspaceId, actor: `user:${userId}`, action: "ai_provider.created", entityType: "ai_provider", entityId: row!.id, metadata: { kind: b.kind, isPaid: b.isPaid, fallbackAllowed: b.fallbackAllowed } }, c);
    return { id: row!.id };
  });
}

export async function updateProvider(workspaceId: string, userId: string, id: string, raw: unknown) {
  const b = ProviderPatch.parse(raw);
  const cur = await q1<ProviderRow>(`SELECT * FROM ai_providers WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!cur) throw notFound("AI provider");
  if (b.baseUrl !== undefined) await assertAiAddress(userId, cur.kind, Boolean(b.baseUrl));
  const baseUrl = b.baseUrl !== undefined ? checkBaseUrl(cur.kind, b.baseUrl) : cur.base_url;
  await tx(async (c) => {
    await q(`UPDATE ai_providers SET label=COALESCE($3,label), base_url=$4, light_model=COALESCE($5,light_model), strong_model=COALESCE($6,strong_model),
        is_paid=COALESCE($7,is_paid), priority=COALESCE($8,priority), fallback_allowed=COALESCE($9,fallback_allowed), enabled=COALESCE($10,enabled),
        price_in_per_mtok=CASE WHEN $11::boolean THEN $12 ELSE price_in_per_mtok END, price_out_per_mtok=CASE WHEN $13::boolean THEN $14 ELSE price_out_per_mtok END,
        last_check_ok=CASE WHEN $15::boolean THEN NULL ELSE last_check_ok END, suspended_at=CASE WHEN $10 IS TRUE THEN NULL ELSE suspended_at END, suspended_reason=CASE WHEN $10 IS TRUE THEN NULL ELSE suspended_reason END, updated_at=now() WHERE workspace_id=$1 AND id=$2`,
      [workspaceId, id, b.label ?? null, baseUrl, b.lightModel ?? null, b.strongModel ?? null, b.isPaid ?? null, b.priority ?? null, b.fallbackAllowed ?? null, b.enabled ?? null,
        b.priceInPerMTok !== undefined, b.priceInPerMTok ?? null, b.priceOutPerMTok !== undefined, b.priceOutPerMTok ?? null, Boolean(b.apiKey || b.baseUrl !== undefined)], c);
    if (b.apiKey) {
      const enc = encryptSecret(b.apiKey, keyAad(id));
      await q(`UPDATE ai_providers SET api_key_ciphertext=$2, key_version=$3 WHERE id=$1`, [id, enc.ciphertext, enc.keyVersion], c);
    }
    await audit({ workspaceId, actor: `user:${userId}`, action: "ai_provider.updated", entityType: "ai_provider", entityId: id, metadata: { fields: Object.keys(b).filter((k) => k !== "apiKey"), keyReplaced: Boolean(b.apiKey) } }, c);
  });
}

export async function deleteProvider(workspaceId: string, userId: string, id: string) {
  const r = await q1(`DELETE FROM ai_providers WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]);
  if (!r) throw notFound("AI provider");
  await audit({ workspaceId, actor: `user:${userId}`, action: "ai_provider.deleted", entityType: "ai_provider", entityId: id });
}

export async function checkProvider(workspaceId: string, id: string) {
  const p = await q1<ProviderRow>(`SELECT * FROM ai_providers WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!p) throw notFound("AI provider");
  const r = await checkProviderRow(p);
  await q(`UPDATE ai_providers SET last_check_at=now(), last_check_ok=$3, last_check_detail=$4 WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, r.ok, r.detail.slice(0, 300)]);
  return r;
}

export async function setBudget(workspaceId: string, userId: string, raw: unknown) {
  const b = BudgetPatch.parse(raw);
  await q(`INSERT INTO ai_budgets(workspace_id, daily_token_limit, monthly_token_limit, daily_cost_limit_usd, monthly_cost_limit_usd, max_output_tokens) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (workspace_id) DO UPDATE SET daily_token_limit=$2, monthly_token_limit=$3, daily_cost_limit_usd=$4, monthly_cost_limit_usd=$5, max_output_tokens=$6, updated_at=now()`,
    [workspaceId, b.dailyTokenLimit, b.monthlyTokenLimit, b.dailyCostLimitUsd, b.monthlyCostLimitUsd, b.maxOutputTokens]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "ai_budget.updated", metadata: b });
}

export async function setAgentSetting(workspaceId: string, userId: string, agent: string, raw: unknown) {
  const key = z.enum(AGENT_KEYS).parse(agent);
  const b = AgentSettingPatch.parse(raw);
  await q(`INSERT INTO agent_settings(workspace_id, agent, enabled, tier_override, daily_action_limit) VALUES ($1,$2,COALESCE($3,true),$4,COALESCE($6,30))
           ON CONFLICT (workspace_id, agent) DO UPDATE SET enabled=COALESCE($3, agent_settings.enabled), tier_override=CASE WHEN $5::boolean THEN $4 ELSE agent_settings.tier_override END,
             daily_action_limit=COALESCE($6, agent_settings.daily_action_limit), updated_at=now()`,
    [workspaceId, key, b.enabled ?? null, b.tierOverride ?? null, b.tierOverride !== undefined, b.dailyActionLimit ?? null]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "agent_setting.updated", metadata: { agent: key, ...b } });
}

export async function agentSettings(workspaceId: string) {
  return q<{ agent: string; enabled: boolean; tier_override: string | null; daily_action_limit: number; model_ref: string | null }>(`SELECT agent, enabled, tier_override, daily_action_limit, model_ref FROM agent_settings WHERE workspace_id=$1`, [workspaceId]);
}

export const LimitInput = z.object({
  scope: z.enum(["agent", "provider", "user", "mission", "campaign"]),
  scopeKey: z.string().trim().min(1).max(80),
  dailyTokens: z.number().int().min(0).nullable(), monthlyTokens: z.number().int().min(0).nullable(),
  dailyCostUsd: z.number().min(0).nullable(), monthlyCostUsd: z.number().min(0).nullable(),
}).strict().refine((x) => x.dailyTokens !== null || x.monthlyTokens !== null || x.dailyCostUsd !== null || x.monthlyCostUsd !== null, "Set at least one limit");

export async function listLimits(workspaceId: string) {
  return q<{ id: string; scope: string; scope_key: string; daily_tokens: string | null; monthly_tokens: string | null; daily_cost_usd: string | null; monthly_cost_usd: string | null; name: string | null }>(
    `SELECT id, scope, scope_key, daily_tokens, monthly_tokens, daily_cost_usd, monthly_cost_usd, COALESCE((SELECT name FROM departments d WHERE d.workspace_id=l.workspace_id AND l.scope='department' AND d.id::text=l.scope_key), (SELECT name FROM custom_agents a WHERE a.workspace_id=l.workspace_id AND 'custom:' || a.id::text=l.scope_key), (SELECT email FROM users u WHERE l.scope='user' AND u.id::text=l.scope_key)) AS name FROM ai_limits l WHERE workspace_id=$1 ORDER BY scope, scope_key`, [workspaceId]);
}

export async function setLimit(workspaceId: string, userId: string, raw: unknown) {
  const b = LimitInput.parse(raw);
  if (b.scope === "agent") z.enum(AGENT_KEYS).parse(b.scopeKey);
  if (b.scope === "provider" && !(await q1(`SELECT 1 FROM ai_providers WHERE workspace_id=$1 AND id::text=$2`, [workspaceId, b.scopeKey]))) throw notFound("AI provider");
  // "*" is a limit for each person of this brand by themselves.
  if (b.scope === "user" && b.scopeKey !== "*" && !(await q1(`SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id::text=$2`, [workspaceId, b.scopeKey]))) throw notFound("Person");
  await q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, daily_tokens, monthly_tokens, daily_cost_usd, monthly_cost_usd) VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (COALESCE(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, scope_key) DO UPDATE SET daily_tokens=$4, monthly_tokens=$5, daily_cost_usd=$6, monthly_cost_usd=$7`,
    [workspaceId, b.scope, b.scopeKey, b.dailyTokens, b.monthlyTokens, b.dailyCostUsd, b.monthlyCostUsd]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "ai_limit.set", metadata: b });
}

export async function deleteLimit(workspaceId: string, userId: string, id: string) {
  const r = await q1(`DELETE FROM ai_limits WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]);
  if (!r) throw notFound("Limit");
  await audit({ workspaceId, actor: `user:${userId}`, action: "ai_limit.delete", entityId: id });
}

// ---- Intelligence Gateway (MVP 4 Phase B) ---------------------------------------------------------
export const ModelInput = z.object({
  providerId: z.string().uuid(),
  modelId: model,
  label: z.string().trim().max(80).nullable().optional(),
  tier: z.enum(["light", "standard", "strong"]),
  tools: z.boolean().default(true),
  vision: z.boolean().default(false),
  structured: z.boolean().default(true),
  priceInPerMTok: price.optional(),
  priceOutPerMTok: price.optional(),
}).strict();

export async function listModels(workspaceId: string) {
  return q<{ id: string; provider_id: string; model_id: string; label: string | null; tier: string; supports_tools: boolean; supports_vision: boolean; supports_structured: boolean; price_in_per_mtok: string | null; price_out_per_mtok: string | null; enabled: boolean }>(
    `SELECT m.* FROM ai_models m JOIN ai_providers p ON p.id=m.provider_id WHERE p.workspace_id=$1 ORDER BY p.priority, m.created_at`, [workspaceId]);
}

export async function addModel(workspaceId: string, userId: string, raw: unknown) {
  const b = ModelInput.parse(raw);
  if (!(await q1(`SELECT 1 FROM ai_providers WHERE workspace_id=$1 AND id=$2 AND scope='workspace'`, [workspaceId, b.providerId]))) throw notFound("AI provider");
  await q(`INSERT INTO ai_models(provider_id, model_id, label, tier, supports_tools, supports_vision, supports_structured, price_in_per_mtok, price_out_per_mtok) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (provider_id, model_id) DO UPDATE SET label=$3, tier=$4, supports_tools=$5, supports_vision=$6, supports_structured=$7, price_in_per_mtok=$8, price_out_per_mtok=$9, enabled=true`,
    [b.providerId, b.modelId, b.label ?? null, b.tier, b.tools, b.vision, b.structured, b.priceInPerMTok ?? null, b.priceOutPerMTok ?? null]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "ai_model.set", metadata: { providerId: b.providerId, modelId: b.modelId, tier: b.tier } });
}

export async function deleteModel(workspaceId: string, userId: string, id: string) {
  const r = await q1(`DELETE FROM ai_models m USING ai_providers p WHERE m.id=$2 AND p.id=m.provider_id AND p.workspace_id=$1 RETURNING m.id`, [workspaceId, id]);
  if (!r) throw notFound("Model");
  await audit({ workspaceId, actor: `user:${userId}`, action: "ai_model.delete", entityId: id });
}

/** Agent's preferred model; must exist in the workspace's catalogue at the time it is set. */
export async function setAgentModel(workspaceId: string, userId: string, agent: string, modelRef: string | null) {
  const key = z.enum(AGENT_KEYS).parse(agent);
  if (modelRef !== null) {
    const { catalogue } = await import("./gateway");
    if (!(await catalogue(workspaceId)).some((c) => c.ref === modelRef)) throw new AppError("MODEL_UNAVAILABLE", "That model is not in this workspace's catalogue", 422);
  }
  await q(`INSERT INTO agent_settings(workspace_id, agent, model_ref) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, agent) DO UPDATE SET model_ref=$3, updated_at=now()`, [workspaceId, key, modelRef]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "agent_setting.model", metadata: { agent: key, modelRef } });
}

/** Opt this workspace in or out of installation-funded built-in models. */
export async function setAllowBuiltin(workspaceId: string, userId: string, allow: boolean) {
  await q(`INSERT INTO ai_budgets(workspace_id, allow_builtin) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET allow_builtin=$2, updated_at=now()`, [workspaceId, allow]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "ai_builtin.opt", metadata: { allow } });
}

/** Availability monitoring (hourly): free model-list checks for every enabled provider. */
export async function checkAllProviders() {
  const rows = await q<ProviderRow>(`SELECT * FROM ai_providers WHERE enabled AND (last_check_at IS NULL OR last_check_at < now() - interval '50 minutes') LIMIT 50`);
  let failed = 0;
  for (const p of rows) {
    const r = await checkProviderRow(p).catch((e: Error) => ({ ok: false, detail: e.message }));
    if (!r.ok) failed++;
    await q(`UPDATE ai_providers SET last_check_at=now(), last_check_ok=$2, last_check_detail=$3 WHERE id=$1`, [p.id, r.ok, r.detail.slice(0, 300)]);
  }
  return { checked: rows.length, failed };
}
