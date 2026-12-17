import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { log } from "@/lib/log";
import { PROVIDER_KINDS, checkBaseUrl, keyAad } from "./providers";

/**
 * Built-in models are funded by whoever runs this installation (TorchCo or the owner), configured only on the server:
 *   BUILTIN_AI_ENABLED=true
 *   BUILTIN_AI_PROVIDERS=[{"kind":"anthropic","label":"Built-in Claude","keyEnv":"BUILTIN_AI_ANTHROPIC_KEY",
 *                          "models":[{"id":"<model id>","tier":"strong","vision":true,"priceIn":3,"priceOut":15}]}]
 *   BUILTIN_AI_ANTHROPIC_KEY=<key>      (keys are referenced by variable name; never in the JSON, never shown)
 * They stay OFF unless BUILTIN_AI_ENABLED=true AND an installation-wide monthly spending limit exists
 * (ai_limits scope 'global' with monthly_cost_usd), and each workspace must be opted in (ai_budgets.allow_builtin).
 * Every built-in model must have prices, so its cost can always be bounded.
 */
const BuiltinConfig = z.array(z.object({
  kind: z.enum(PROVIDER_KINDS),
  label: z.string().trim().min(1).max(60),
  keyEnv: z.string().regex(/^BUILTIN_AI_[A-Z0-9_]{1,60}$/),
  baseUrl: z.string().url().optional(),
  models: z.array(z.object({
    id: z.string().min(1).max(120), label: z.string().max(80).optional(), tier: z.enum(["light", "standard", "strong"]),
    tools: z.boolean().default(true), vision: z.boolean().default(false), structured: z.boolean().default(true),
    priceIn: z.number().min(0), priceOut: z.number().min(0),
  })).min(1).max(20),
})).max(10);

export type BuiltinStatus = { enabled: boolean; reason: string; providers: number };

export async function builtinStatus(): Promise<BuiltinStatus> {
  if (process.env.BUILTIN_AI_ENABLED !== "true") return { enabled: false, reason: "Built-in models are switched off on this installation.", providers: 0 };
  const cap = await q1<{ monthly_cost_usd: string | null }>(`SELECT monthly_cost_usd FROM ai_limits WHERE scope='global' AND workspace_id IS NULL`);
  if (!cap?.monthly_cost_usd) return { enabled: false, reason: "Built-in models need an installation-wide monthly spending limit before they can be used.", providers: 0 };
  const n = await q1<{ n: number }>(`SELECT count(*)::int n FROM ai_providers WHERE scope='builtin' AND enabled`);
  return { enabled: (n?.n ?? 0) > 0, reason: (n?.n ?? 0) > 0 ? `Funded built-in models available (installation cap $${Number(cap.monthly_cost_usd).toFixed(2)}/month).` : "No valid built-in provider is configured.", providers: n?.n ?? 0 };
}

let lastSync = 0;
/** Mirrors the server configuration into ai_providers/ai_models (at most every 5 minutes). Invalid entries are skipped. */
export async function syncBuiltinProviders(force = false) {
  if (!force && Date.now() - lastSync < 5 * 60_000) return;
  lastSync = Date.now();
  let config: z.infer<typeof BuiltinConfig> = [];
  if (process.env.BUILTIN_AI_ENABLED === "true" && process.env.BUILTIN_AI_PROVIDERS) {
    try {
      config = BuiltinConfig.parse(JSON.parse(process.env.BUILTIN_AI_PROVIDERS));
    } catch (e) {
      log("warn", "BUILTIN_AI_PROVIDERS is invalid; built-in models disabled", { err: (e as Error).message.slice(0, 200) });
      config = [];
    }
  }
  await tx(async (c) => {
    const keep: string[] = [];
    for (const b of config) {
      const key = process.env[b.keyEnv];
      if (!key && b.kind !== "ollama") { log("warn", "built-in provider skipped: key variable not set", { label: b.label }); continue; }
      let base: string | null;
      try { base = checkBaseUrl(b.kind, b.baseUrl); } catch { log("warn", "built-in provider skipped: invalid base URL", { label: b.label }); continue; }
      const cheapest = [...b.models].sort((x, y) => x.priceIn + x.priceOut - (y.priceIn + y.priceOut))[0]!;
      const strongest = b.models.find((m) => m.tier === "strong") ?? b.models[b.models.length - 1]!;
      const row = await q1<{ id: string }>(
        `INSERT INTO ai_providers(workspace_id, scope, kind, label, base_url, light_model, strong_model, is_paid, priority, fallback_allowed, enabled, price_in_per_mtok, price_out_per_mtok)
         VALUES (NULL,'builtin',$1,$2,$3,$4,$5,true,500,true,true,$6,$7)
         ON CONFLICT (label) WHERE scope='builtin' DO UPDATE SET kind=EXCLUDED.kind, base_url=EXCLUDED.base_url, light_model=EXCLUDED.light_model, strong_model=EXCLUDED.strong_model,
           price_in_per_mtok=EXCLUDED.price_in_per_mtok, price_out_per_mtok=EXCLUDED.price_out_per_mtok, enabled=CASE WHEN ai_providers.suspended_at IS NULL THEN true ELSE false END, updated_at=now()
         RETURNING id`, [b.kind, b.label, base, cheapest.id, strongest.id, Math.max(...b.models.map((m) => m.priceIn)), Math.max(...b.models.map((m) => m.priceOut))], c);
      if (key) {
        const enc = encryptSecret(key, keyAad(row!.id));
        await q(`UPDATE ai_providers SET api_key_ciphertext=$2, key_version=$3 WHERE id=$1`, [row!.id, enc.ciphertext, enc.keyVersion], c);
      }
      await q(`DELETE FROM ai_models WHERE provider_id=$1 AND NOT (model_id = ANY($2))`, [row!.id, b.models.map((m) => m.id)], c);
      for (const m of b.models)
        await q(`INSERT INTO ai_models(provider_id, model_id, label, tier, supports_tools, supports_vision, supports_structured, price_in_per_mtok, price_out_per_mtok) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
                 ON CONFLICT (provider_id, model_id) DO UPDATE SET label=$3, tier=$4, supports_tools=$5, supports_vision=$6, supports_structured=$7, price_in_per_mtok=$8, price_out_per_mtok=$9, enabled=true`,
          [row!.id, m.id, m.label ?? null, m.tier, m.tools, m.vision, m.structured, m.priceIn, m.priceOut], c);
      keep.push(row!.id);
    }
    await q(`UPDATE ai_providers SET enabled=false, updated_at=now() WHERE scope='builtin' AND NOT (id = ANY($1::uuid[]))`, [keep], c);
  });
}

/** Test hook. */
export function resetBuiltinSync() {
  lastSync = 0;
}
