import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1 } from "@/lib/db";
import { addModel, createProvider, setAgentModel, setAllowBuiltin, updateProvider } from "@/ai/config";
import { engineGenerate } from "@/ai/engine";
import { setModelFactory } from "@/ai/providers";
import { catalogue, classify, route } from "@/ai/gateway";
import { builtinStatus, resetBuiltinSync, syncBuiltinProviders } from "@/ai/builtin";
import { compareModels } from "@/ai/compare";
import { runAgent } from "@/agents/run";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// MVP 4 Phase B. SIMULATED models only.
const usage = { inputTokens: { total: 20, noCache: 20, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 30, text: 30, reasoning: undefined } };
let owner: string, ws: string;
const used: string[] = [];
let failModel: string | null = null;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  used.length = 0;
  failModel = null;
  for (const k of ["BUILTIN_AI_ENABLED", "BUILTIN_AI_PROVIDERS", "BUILTIN_AI_TEST_KEY"]) delete process.env[k];
  resetBuiltinSync();
  setModelFactory((p, m) => new MockLanguageModelV4({ provider: p.kind, modelId: m, doGenerate: async () => {
    used.push(`${p.label}/${m}`);
    if (failModel === m) throw new Error("model down");
    return { content: [{ type: "text", text: `answer from ${m}` }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
  } }));
});
afterEach(() => setModelFactory(null));
const gen = (over: Record<string, unknown> = {}) => engineGenerate({ workspaceId: ws, purpose: "chat", tier: "light", system: "s", messages: [{ role: "user", content: "hi" }], ...over });
const image = [{ role: "user" as const, content: [{ type: "text" as const, text: "look" }, { type: "image" as const, image: Buffer.from("x"), mediaType: "image/png" }] }];

async function setup() {
  const local = (await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "llama-small", strongModel: "llama-small", isPaid: false, priority: 1 })).id;
  const paid = (await createProvider(ws, owner, { kind: "openai", label: "Cloud", apiKey: "k", lightModel: "cloud-mini", strongModel: "cloud-max", isPaid: true, priority: 2, fallbackAllowed: true, priceInPerMTok: 1, priceOutPerMTok: 4 })).id;
  await addModel(ws, owner, { providerId: paid, modelId: "cloud-mini", tier: "light", vision: true, priceInPerMTok: 0.2, priceOutPerMTok: 0.8 });
  await addModel(ws, owner, { providerId: paid, modelId: "cloud-max", tier: "strong", vision: true, priceInPerMTok: 3, priceOutPerMTok: 15 });
  return { local, paid };
}

describe("complexity classification (deterministic)", () => {
  it("planning is strong, compression light, long or tool-heavy prompts standard", () => {
    expect(classify({ purpose: "mission_plan", tierHint: "light", promptTokens: 10, toolCount: 0 })).toBe("strong");
    expect(classify({ purpose: "compression", tierHint: "strong", promptTokens: 10, toolCount: 0 })).toBe("light");
    expect(classify({ purpose: "chat", tierHint: "light", promptTokens: 15000, toolCount: 0 })).toBe("standard");
    expect(classify({ purpose: "chat", tierHint: "light", promptTokens: 100, toolCount: 20 })).toBe("light");
  });
});

describe("routing", () => {
  it("chooses the cheapest capable authorised model: free local for light work, a strong model for planning", async () => {
    await setup();
    expect((await gen()).model).toBe("llama-small");
    expect((await gen({ purpose: "mission_plan" })).model).toBe("cloud-max"); // only strong-tier model
    expect(used).toEqual(["Local/llama-small", "Cloud/cloud-max"]);
  });
  it("routes image requests only to models marked as reading images; refuses honestly when none can", async () => {
    const { paid } = await setup();
    expect((await gen({ messages: image })).model).toBe("cloud-mini");
    await q(`UPDATE ai_models SET supports_vision=false WHERE provider_id=$1`, [paid]);
    await expect(gen({ messages: image })).rejects.toMatchObject({ code: "NO_CAPABLE_MODEL" });
  });
  it("never routes automatically to a paid provider the owner did not authorise", async () => {
    const { paid } = await setup();
    await updateProvider(ws, owner, paid, { fallbackAllowed: false });
    expect((await gen({ purpose: "mission_plan" })).model).toBe("llama-small"); // weaker but authorised
    expect((await catalogue(ws)).filter((c) => c.provider.label === "Cloud").every((c) => !c.autoAllowed)).toBe(true);
  });
  it("honours a manual model choice, validates it, and falls back only to authorised models", async () => {
    const { paid } = await setup();
    expect((await gen({ modelRef: `${paid}:cloud-max` })).model).toBe("cloud-max");
    await expect(gen({ modelRef: `${paid}:nope` })).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
    const { local } = await setup().catch(() => ({ local: "" })).then(async () => ({ local: (await q1<{ id: string }>(`SELECT id FROM ai_providers WHERE label='Local'`))!.id }));
    await expect(gen({ modelRef: `${local}:llama-small`, messages: image })).rejects.toMatchObject({ code: "MODEL_INCAPABLE" });
    failModel = "cloud-max";
    const r = await gen({ modelRef: `${paid}:cloud-max` });
    expect(r).toMatchObject({ fellBack: true });
  });
  it("skips providers whose recent availability check failed", async () => {
    const { local } = await setup();
    await q(`UPDATE ai_providers SET last_check_ok=false, last_check_at=now() WHERE id=$1`, [local]);
    expect((await gen()).model).toBe("cloud-mini");
  });
  it("uses an agent's preferred model; the actual model is reported", async () => {
    const { paid } = await setup();
    await setAgentModel(ws, owner, "scout", `${paid}:cloud-mini`);
    const r = await runAgent({ workspaceId: ws, tz: "UTC", userId: owner }, { agent: "scout", messages: [{ role: "user", content: "trends?" }], maxSteps: 1 });
    expect(r).toMatchObject({ model: "cloud-mini", providerLabel: "Cloud", modelRef: `${paid}:cloud-mini` });
    await expect(setAgentModel(ws, owner, "scout", `${paid}:missing`)).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
  });
});

describe("built-in (installation-funded) models", () => {
  const config = JSON.stringify([{ kind: "openai_compatible", label: "Built-in Fast", keyEnv: "BUILTIN_AI_TEST_KEY", baseUrl: "https://builtin.example.com/v1", models: [{ id: "bi-small", tier: "light", priceIn: 0.1, priceOut: 0.4 }] }]);
  it("stay off without server enablement, an installation spending cap and the workspace opt-in", async () => {
    expect((await builtinStatus()).enabled).toBe(false);
    Object.assign(process.env, { BUILTIN_AI_ENABLED: "true", BUILTIN_AI_PROVIDERS: config, BUILTIN_AI_TEST_KEY: "sk-builtin-secret" });
    await syncBuiltinProviders(true);
    expect(await builtinStatus()).toMatchObject({ enabled: false, reason: expect.stringMatching(/monthly spending limit/) });
    await q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, monthly_cost_usd) VALUES (NULL,'global','',50)`);
    expect((await builtinStatus()).enabled).toBe(true);
    await expect(route(ws, { tier: "light", tools: false, vision: false, structured: false })).rejects.toMatchObject({ code: "AI_NOT_CONFIGURED" }); // not opted in
    await setAllowBuiltin(ws, owner, true);
    const r = await gen();
    expect(r).toMatchObject({ model: "bi-small", builtin: true });
    const usageRow = await q1<{ cost_usd: string }>(`SELECT cost_usd FROM ai_usage WHERE status='ok'`);
    expect(Number(usageRow!.cost_usd)).toBeGreaterThan(0); // priced: counted against the installation cap
    const stored = await q1<{ api_key_ciphertext: string; workspace_id: string | null }>(`SELECT api_key_ciphertext, workspace_id FROM ai_providers WHERE scope='builtin'`);
    expect(stored!.api_key_ciphertext).not.toContain("sk-builtin-secret");
    expect(stored!.workspace_id).toBeNull();
    expect(JSON.stringify(await catalogue(ws))).not.toContain("sk-builtin-secret");
  });
  it("invalid server configuration (missing prices) disables built-in models", async () => {
    Object.assign(process.env, { BUILTIN_AI_ENABLED: "true", BUILTIN_AI_PROVIDERS: JSON.stringify([{ kind: "openai", label: "X", keyEnv: "BUILTIN_AI_TEST_KEY", models: [{ id: "m", tier: "light" }] }]), BUILTIN_AI_TEST_KEY: "k" });
    await q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, monthly_cost_usd) VALUES (NULL,'global','',50)`);
    await syncBuiltinProviders(true);
    expect((await builtinStatus()).enabled).toBe(false);
  });
});

describe("model comparison", () => {
  it("runs the same prompt on several models, reporting tokens, cost and failures separately", async () => {
    const { local, paid } = await setup();
    failModel = "cloud-max";
    const r = await compareModels(ws, owner, { prompt: "Write a hook", modelRefs: [`${local}:llama-small`, `${paid}:cloud-mini`, `${paid}:cloud-max`] });
    expect(r.map((x) => [x.ok, x.ok ? x.text : x.error?.slice(0, 10)])).toEqual([[true, "answer from llama-small"], [true, "answer from cloud-mini"], [false, expect.any(String)]]);
    expect(r[1]).toMatchObject({ inputTokens: 20, outputTokens: 30 });
    expect((r[1] as { costUsd: number }).costUsd).toBeCloseTo((20 * 0.2 + 30 * 0.8) / 1e6);
  });
});
