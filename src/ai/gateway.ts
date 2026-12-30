import type { ModelMessage } from "ai";
import { q, q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { syncBuiltinProviders, builtinStatus } from "./builtin";
import type { ProviderRow } from "./providers";
import { restingModels } from "./health";

/**
 * Torch Intelligence Gateway: one catalogue of models (the workspace's own providers plus, when the installation
 * owner has funded them and the workspace opted in, built-in models), and deterministic routing:
 *  - explicit choice (manual model in the Arena, or an agent's preferred model) first;
 *  - otherwise the cheapest AUTHORISED model that has the needed capabilities and tier.
 * Authorised for automatic use = the workspace's preferred provider, providers the owner allowed as fallbacks,
 * and opted-in built-in models. A paid provider is never chosen automatically otherwise.
 */
export type ModelTier = "light" | "standard" | "strong";
export type Needs = { tier: ModelTier; tools: boolean; vision: boolean; structured: boolean };
export type Candidate = {
  ref: string; provider: ProviderRow; model: string; label: string; tier: ModelTier;
  tools: boolean; vision: boolean; structured: boolean; builtin: boolean; autoAllowed: boolean; available: boolean; /** Overloaded or out of its limit a moment ago: used last. */ resting: boolean; priceScore: number;
};

const TIER_RANK: Record<ModelTier, number> = { light: 0, standard: 1, strong: 2 };
export const modelRef = (providerId: string, model: string) => `${providerId}:${model}`;

/** Deterministic task-complexity classification (no model call). */
export function classify(i: { purpose: string; tierHint: "light" | "strong"; promptTokens: number; toolCount: number }): ModelTier {
  if (["mission_plan", "mission_review", "debate"].includes(i.purpose)) return "strong";
  if (["compression", "compare_light"].includes(i.purpose)) return "light";
  if (i.tierHint === "strong") return "strong";
  // Tool count does not raise the tier: most agents carry many tools, and routine tool use is light work.
  if (i.promptTokens > 12000) return "standard";
  return "light";
}

export function hasImages(messages: ModelMessage[]) {
  return messages.some((m) => Array.isArray(m.content) && (m.content as { type?: string }[]).some((p) => p.type === "image" || p.type === "file"));
}

type ModelRow = { provider_id: string; model_id: string; label: string | null; tier: ModelTier; supports_tools: boolean; supports_vision: boolean; supports_structured: boolean; price_in_per_mtok: string | null; price_out_per_mtok: string | null };

/** Every model this workspace may use, with authorisation and availability flags. */
export async function catalogue(workspaceId: string): Promise<Candidate[]> {
  await syncBuiltinProviders();
  const own = await q<ProviderRow & { scope: string }>(`SELECT * FROM ai_providers WHERE workspace_id=$1 AND enabled ORDER BY priority, created_at`, [workspaceId]);
  const allowBuiltin = (await q1<{ allow_builtin: boolean }>(`SELECT allow_builtin FROM ai_budgets WHERE workspace_id=$1`, [workspaceId]))?.allow_builtin ?? false;
  const builtin = allowBuiltin && (await builtinStatus()).enabled
    ? await q<ProviderRow & { scope: string }>(`SELECT * FROM ai_providers WHERE scope='builtin' AND enabled ORDER BY priority, label`) : [];
  const providers = [...own, ...builtin];
  if (!providers.length) return [];
  const models = await q<ModelRow>(`SELECT * FROM ai_models WHERE provider_id = ANY($1) AND enabled ORDER BY created_at`, [providers.map((p) => p.id)]);
  const out: Candidate[] = [], resting = await restingModels(providers.map((p) => p.id));
  const recentFailure = (p: ProviderRow) => p.last_check_ok === false && p.last_check_at !== null && Date.now() - new Date(p.last_check_at).getTime() < 2 * 3600_000;
  for (const [i, p] of providers.entries()) {
    const isBuiltin = p.scope === "builtin";
    const autoAllowed = isBuiltin || i === 0 || p.fallback_allowed;
    const rows = models.filter((m) => m.provider_id === p.id);
    const list: ModelRow[] = rows.length ? rows : [
      { provider_id: p.id, model_id: p.light_model, label: null, tier: "light", supports_tools: true, supports_vision: false, supports_structured: true, price_in_per_mtok: null, price_out_per_mtok: null },
      ...(p.strong_model !== p.light_model ? [{ provider_id: p.id, model_id: p.strong_model, label: null, tier: "strong" as const, supports_tools: true, supports_vision: false, supports_structured: true, price_in_per_mtok: null, price_out_per_mtok: null }] : []),
    ];
    for (const m of list) {
      const priced: ProviderRow = { ...p, price_in_per_mtok: m.price_in_per_mtok ?? p.price_in_per_mtok, price_out_per_mtok: m.price_out_per_mtok ?? p.price_out_per_mtok };
      const priceScore = !priced.is_paid ? 0 : priced.price_in_per_mtok === null || priced.price_out_per_mtok === null ? Number.POSITIVE_INFINITY : Number(priced.price_in_per_mtok) + 3 * Number(priced.price_out_per_mtok);
      out.push({ ref: modelRef(p.id, m.model_id), provider: priced, model: m.model_id, label: `${m.label ?? m.model_id} · ${p.label}`, tier: m.tier,
        tools: m.supports_tools, vision: m.supports_vision, structured: m.supports_structured, builtin: isBuiltin, autoAllowed, available: !recentFailure(p), resting: resting.has(modelRef(p.id, m.model_id)), priceScore });
    }
  }
  return out;
}

const capable = (c: Candidate, n: Needs) => (!n.tools || c.tools) && (!n.vision || c.vision) && (!n.structured || c.structured);

/**
 * Ordered candidates for a call. The first is used; later ones are authorised fallbacks. Throws an honest
 * error when nothing fits (no provider, a requested model is unknown, or no model has the needed capability).
 */
export async function route(workspaceId: string, needs: Needs, explicitRef?: string | null): Promise<Candidate[]> {
  const all = await catalogue(workspaceId);
  if (!all.length) throw new AppError("AI_NOT_CONFIGURED", "No AI provider is configured. Add your own API key or a local Ollama server in AI Engine settings; Torch Growth does not pay for AI usage unless the installation owner enabled funded built-in models for this workspace.", 409);
  const auto = all.filter((c) => c.autoAllowed && c.available && capable(c, needs))
    .sort((a, b) => {
      const da = TIER_RANK[a.tier] - TIER_RANK[needs.tier], db = TIER_RANK[b.tier] - TIER_RANK[needs.tier];
      const ka = da === 0 ? 0 : da > 0 ? da : 10 - da, kb = db === 0 ? 0 : db > 0 ? db : 10 - db; // exact tier, then stronger, then weaker
      return Number(a.resting) - Number(b.resting) || ka - kb || a.priceScore - b.priceScore || (a.builtin === b.builtin ? 0 : a.builtin ? 1 : -1); // owner's own models before built-in at equal cost
    });
  if (explicitRef) {
    const chosen = all.find((c) => c.ref === explicitRef);
    if (!chosen) throw new AppError("MODEL_UNAVAILABLE", "The selected model is not available (switched off, removed, or not enabled for this workspace)", 409);
    if (!capable(chosen, needs)) throw new AppError("MODEL_INCAPABLE", `${chosen.label} does not support ${[needs.vision && !chosen.vision && "images", needs.tools && !chosen.tools && "tools", needs.structured && !chosen.structured && "structured output"].filter(Boolean).join(", ")}`, 409);
    return [chosen, ...auto.filter((c) => c.ref !== chosen.ref)];
  }
  if (!auto.length) {
    const reason = needs.vision && !all.some((c) => c.vision) ? "No configured model is marked as able to read images. Add a vision model in AI Engine, or remove the image." : "No authorised model is currently available for this task (check provider status in AI Engine).";
    throw new AppError("NO_CAPABLE_MODEL", reason, 409);
  }
  return auto;
}
