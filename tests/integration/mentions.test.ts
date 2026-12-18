import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1 } from "@/lib/db";
import { createProvider } from "@/ai/config";
import { catalogue } from "@/ai/gateway";
import { setModelFactory } from "@/ai/providers";
import { createConversation, prepareTurn } from "@/agents/conversations";
import { resolveMentions, searchMentions } from "@/agents/mentions";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

// SIMULATED models only (AI SDK MockLanguageModelV4).
const usage = { inputTokens: { total: 40, noCache: 40, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 12, text: 12, reasoning: undefined } };
let owner: string, ws: string, other: string;
let prompts: string[] = [];
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner, "Brand A");
  other = await seedWorkspace(owner, "Brand B");
  prompts = [];
  setModelFactory((p, model) => new MockLanguageModelV4({
    provider: p.kind, modelId: model,
    doGenerate: async (opts) => {
      prompts.push(JSON.stringify(opts.prompt));
      return { content: [{ type: "text", text: "Scout says: two trends found." }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
    },
  }));
  await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "small", strongModel: "big", isPaid: false });
});
afterEach(() => setModelFactory(null));
const ctx = () => ({ workspaceId: ws, userId: owner });

describe("autocomplete", () => {
  it("offers every mention type with real availability, and only this user's brands", async () => {
    await seedConnection(ws, { provider: "linkedin" });
    const prod = await seedProduct(ws);
    await q(`INSERT INTO agent_settings(workspace_id, agent, enabled) VALUES ($1,'boost',false) ON CONFLICT (workspace_id, agent) DO UPDATE SET enabled=false`, [ws]);
    const all = await searchMentions(ctx(), "", 200);
    const types = new Set(all.map((i) => i.type));
    for (const t of ["agent", "model", "bot", "brand", "platform", "tool", "product"]) expect(types.has(t as never)).toBe(true);
    expect(all.find((i) => i.type === "agent" && i.id === "boost")).toMatchObject({ available: false, reason: "Switched off in AI Engine" });
    expect(all.find((i) => i.type === "brand" && i.id === other)).toMatchObject({ available: false });
    expect(all.find((i) => i.type === "product" && i.id === prod)!.available).toBe(true);
    expect(all.findIndex((i) => !i.available)).toBeGreaterThan(all.findIndex((i) => i.available)); // available first
    const stranger = await seedOwner("stranger@example.test");
    const foreign = await seedWorkspace(stranger, "Not Yours");
    expect(all.some((i) => i.id === foreign)).toBe(false);
    const scout = await searchMentions(ctx(), "sco");
    expect(scout[0]).toMatchObject({ type: "agent", id: "scout" });
  });
});

describe("resolution", () => {
  it("refuses unavailable, foreign and other-brand mentions, and more than one model", async () => {
    const foreignProduct = await seedProduct(other);
    await expect(resolveMentions(ctx(), [{ type: "product", id: foreignProduct }])).rejects.toMatchObject({ code: "MENTION_UNAVAILABLE" });
    await expect(resolveMentions(ctx(), [{ type: "brand", id: other }])).rejects.toMatchObject({ code: "MENTION_UNAVAILABLE" });
    await expect(resolveMentions(ctx(), [{ type: "bot", id: "trends" }])).rejects.toThrow(/Bot is off/);
    await expect(resolveMentions(ctx(), [{ type: "agent", id: "hacker" }])).rejects.toMatchObject({ code: "MENTION_UNAVAILABLE" });
    const models = await catalogue(ws);
    await expect(resolveMentions(ctx(), models.slice(0, 2).map((m) => ({ type: "model" as const, id: m.ref })))).rejects.toMatchObject({ code: "ONE_MODEL" });
    const prod = await seedProduct(ws);
    const r = await resolveMentions(ctx(), [{ type: "agent", id: "scout" }, { type: "model", id: models[1]!.ref }, { type: "product", id: prod }, { type: "brand", id: ws }]);
    expect(r.agents).toEqual(["scout"]);
    expect(r.modelRef).toBe(models[1]!.ref);
    expect(r.references).toContain(`product "Money Mechanics" (id ${prod})`);
  });

  it("turns mentions into structured routing: one agent direct, several a team, a model override, references in context", async () => {
    const conv = await createConversation(ws, owner);
    const models = await catalogue(ws);
    const prod = await seedProduct(ws);
    const t1 = await prepareTurn(ws, conv, { text: "What is trending?", mentions: [{ type: "agent", id: "scout" }, { type: "model", id: models[1]!.ref }, { type: "product", id: prod }] }, owner);
    expect(t1).toMatchObject({ agent: "scout", mode: "chat", modelRef: models[1]!.ref });
    expect(t1.context).toContain("Referenced by the owner with @mentions");
    expect((await q1<{ mentions: { type: string }[] }>(`SELECT mentions FROM messages WHERE id=$1`, [t1.userMessageId]))!.mentions.map((m) => m.type)).toEqual(["agent", "model", "product"]);
    await q(`UPDATE messages SET status='complete' WHERE conversation_id=$1`, [conv]);
    const t2 = await prepareTurn(ws, conv, { text: "Plan the week", mentions: [{ type: "agent", id: "scout" }, { type: "agent", id: "creative" }] }, owner);
    expect(t2).toMatchObject({ mode: "team", agent: "commander", team: ["scout", "creative"] });
    await q(`UPDATE messages SET status='complete' WHERE conversation_id=$1`, [conv]);
    // Unavailable mention: nothing is stored.
    const before = (await q1<{ n: number }>(`SELECT count(*)::int n FROM messages WHERE conversation_id=$1`, [conv]))!.n;
    await expect(prepareTurn(ws, conv, { text: "x", mentions: [{ type: "brand", id: other }] }, owner)).rejects.toMatchObject({ code: "MENTION_UNAVAILABLE" });
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM messages WHERE conversation_id=$1`, [conv]))!.n).toBe(before);
  });
});

describe("agents mentioning agents", () => {
  it("consults another agent within delegation limits and never from inside a consultation", async () => {
    const base = { workspaceId: ws, tz: "UTC", userId: owner, agent: "commander" };
    const r = await executeTool({ ...base, consults: { n: 0 } }, "consult_agent", { agent: "scout", question: "What trends matter this week?" });
    expect(r.status).toBe("ok");
    expect(JSON.stringify(r)).toContain("Scout says: two trends found.");
    const counter = { n: 2 };
    const capped = await executeTool({ ...base, consults: counter }, "consult_agent", { agent: "scout", question: "Another question here" });
    expect(JSON.stringify(capped)).toContain("At most 2 consultations per answer");
    const nested = await executeTool({ ...base, agent: "scout", consultDepth: 1 }, "consult_agent", { agent: "creative", question: "Write me a hook please" });
    expect(JSON.stringify(nested)).toContain("cannot consult other agents");
    await q(`INSERT INTO agent_settings(workspace_id, agent, enabled) VALUES ($1,'guardian',false) ON CONFLICT (workspace_id, agent) DO UPDATE SET enabled=false`, [ws]);
    expect(JSON.stringify(await executeTool(base, "consult_agent", { agent: "guardian", question: "Is it safe to publish?" }))).toContain("switched off by the owner");
  });
});
