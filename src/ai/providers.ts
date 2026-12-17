import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { decryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

/**
 * Provider-independent model layer. Every provider is owner-configured and owner-funded: Torch Growth
 * ships no API key and never pays for inference. Ollama (and other local servers) cost nothing per call.
 */
export const PROVIDER_KINDS = ["openai", "anthropic", "google", "deepseek", "qwen", "ollama", "openai_compatible"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const PROVIDER_META: Record<ProviderKind, { label: string; defaultBaseUrl: string | null; needsKey: boolean; paidByDefault: boolean; note: string }> = {
  openai: { label: "OpenAI", defaultBaseUrl: "https://api.openai.com/v1", needsKey: true, paidByDefault: true, note: "Billed by OpenAI per token." },
  anthropic: { label: "Anthropic Claude", defaultBaseUrl: "https://api.anthropic.com/v1", needsKey: true, paidByDefault: true, note: "Billed by Anthropic per token." },
  google: { label: "Google Gemini", defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta", needsKey: true, paidByDefault: true, note: "Gemini API key from Google AI Studio; free-tier limits and paid tiers are set by Google." },
  deepseek: { label: "DeepSeek", defaultBaseUrl: "https://api.deepseek.com/v1", needsKey: true, paidByDefault: true, note: "OpenAI-compatible API, billed by DeepSeek." },
  qwen: { label: "Qwen (Alibaba Cloud Model Studio)", defaultBaseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", needsKey: true, paidByDefault: true, note: "OpenAI-compatible mode; billed by Alibaba Cloud. Use your region's endpoint." },
  ollama: { label: "Ollama (self-hosted)", defaultBaseUrl: "http://localhost:11434/v1", needsKey: false, paidByDefault: false, note: "Runs on your own machine or server; no per-call cost. Models must be pulled first." },
  openai_compatible: { label: "Other OpenAI-compatible server", defaultBaseUrl: null, needsKey: false, paidByDefault: true, note: "vLLM, LM Studio, llama.cpp server, OpenRouter… Declare whether it bills you." },
};

export type ProviderRow = {
  id: string; workspace_id: string; kind: ProviderKind; label: string; base_url: string | null; api_key_ciphertext: string | null;
  light_model: string; strong_model: string; is_paid: boolean; priority: number; fallback_allowed: boolean; enabled: boolean;
  price_in_per_mtok: string | null; price_out_per_mtok: string | null;
  last_check_at: Date | null; last_check_ok: boolean | null; last_check_detail: string | null;
  suspended_at?: Date | null; suspended_reason?: string | null;
};

export const keyAad = (id: string) => `ai_provider:${id}`;

/** Validates an owner-supplied base URL. Production requires https except for a self-hosted Ollama on a private address. */
export function checkBaseUrl(kind: ProviderKind, raw: string | null | undefined): string | null {
  const url = (raw ?? "").trim() || PROVIDER_META[kind].defaultBaseUrl;
  if (!url) throw new AppError("AI_BASE_URL_REQUIRED", "This provider needs a base URL", 422);
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new AppError("AI_BASE_URL_INVALID", "Base URL is not a valid URL", 422);
  }
  if (!["https:", "http:"].includes(u.protocol) || u.username || u.password) throw new AppError("AI_BASE_URL_INVALID", "Base URL must be http(s) without credentials", 422);
  if (env().NODE_ENV === "production" && u.protocol !== "https:" && kind !== "ollama" && kind !== "openai_compatible")
    throw new AppError("AI_BASE_URL_INSECURE", "Use https for hosted AI providers", 422);
  return url.replace(/\/$/, "");
}

export type ModelFactory = (p: ProviderRow, modelId: string) => LanguageModel;

const realFactory: ModelFactory = (p, modelId) => {
  const apiKey = p.api_key_ciphertext ? decryptSecret(p.api_key_ciphertext, keyAad(p.id)) : undefined;
  const baseURL = p.base_url ?? PROVIDER_META[p.kind].defaultBaseUrl ?? undefined;
  switch (p.kind) {
    case "openai":
      return createOpenAI({ apiKey, baseURL })(modelId);
    case "anthropic":
      return createAnthropic({ apiKey, baseURL })(modelId);
    case "google":
      return createGoogle({ apiKey, baseURL })(modelId);
    default:
      // DeepSeek, Qwen (compatible mode), Ollama (/v1) and other servers speak the OpenAI chat API.
      return createOpenAICompatible({ name: p.kind, baseURL: baseURL!, apiKey: apiKey || undefined, includeUsage: true })(modelId);
  }
};

let factory: ModelFactory = realFactory;
/** Test hook: inject mock language models (ai/test). Never used in production code paths. */
export function setModelFactory(f: ModelFactory | null) {
  factory = f ?? realFactory;
}
export const modelFor: ModelFactory = (p, id) => factory(p, id);

export type CheckResult = { ok: boolean; detail: string; models?: string[] };
export type ProviderChecker = (p: ProviderRow) => Promise<CheckResult>;

/**
 * Availability check via each provider's model-listing endpoint (no tokens are generated, so it costs nothing).
 * Reports whether the configured models are listed.
 */
const realChecker: ProviderChecker = async (p) => {
  const apiKey = p.api_key_ciphertext ? decryptSecret(p.api_key_ciphertext, keyAad(p.id)) : "";
  const base = (p.base_url ?? PROVIDER_META[p.kind].defaultBaseUrl ?? "").replace(/\/$/, "");
  let url = `${base}/models`;
  const headers: Record<string, string> = {};
  if (p.kind === "anthropic") Object.assign(headers, { "x-api-key": apiKey, "anthropic-version": "2023-06-01" });
  else if (p.kind === "google") headers["x-goog-api-key"] = apiKey;
  else if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (p.kind === "google") url = `${base}/models?pageSize=1000`;
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(15000), redirect: "error" });
  } catch (e) {
    return { ok: false, detail: `Could not reach ${new URL(base).host} (${(e as Error).name})` };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, detail: `The provider rejected the API key (${res.status})` };
  if (!res.ok) return { ok: false, detail: `Model list request failed (${res.status})` };
  const j = (await res.json().catch(() => ({}))) as { data?: { id?: string }[]; models?: { name?: string }[] };
  const ids = [...(j.data ?? []).map((m) => m.id ?? ""), ...(j.models ?? []).map((m) => (m.name ?? "").replace(/^models\//, ""))].filter(Boolean);
  const missing = [p.light_model, p.strong_model].filter((m) => ids.length && !ids.includes(m));
  return { ok: missing.length === 0, models: ids.slice(0, 200), detail: missing.length ? `Reachable, but these configured models are not listed: ${missing.join(", ")}` : `Reachable; ${ids.length} models listed` };
};

let checker: ProviderChecker = realChecker;
export function setProviderChecker(c: ProviderChecker | null) {
  checker = c ?? realChecker;
}
export const checkProviderRow: ProviderChecker = (p) => checker(p);
