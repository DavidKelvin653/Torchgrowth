import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1 } from "@/lib/db";
import { createProvider } from "@/ai/config";
import { setModelFactory } from "@/ai/providers";
import { createConversation, prepareTurn } from "@/agents/conversations";
import { searchMentions } from "@/agents/mentions";
import { executeTool, resolveAgent } from "@/agents/guardian";
import { AGENTS } from "@/agents/registry";
import { allowedCustomTools } from "@/agents/custom-catalogue";
import { addKnowledge, chunk, createCustom, defaultConfig, draftFromDescription, duplicate, exportCustom, importCustom, overlapReport, rollback, runCustom, setStatus, updateCustom, versions, type AgentConfigT } from "@/agents/custom";
import "@/agents/tools-ops";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED models only (AI SDK MockLanguageModelV4). No live provider is called.
const usage = { inputTokens: { total: 40, noCache: 40, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 12, text: 12, reasoning: undefined } };
let owner: string, ws: string, other: string;
let prompts: string[] = [];
let reply = "Wholesale answer.";
const tctx = (agent: string, w = ws) => ({ workspaceId: w, tz: "UTC", userId: owner, agent });
const cfg = (over: Partial<AgentConfigT> = {}): AgentConfigT => ({ ...defaultConfig(), role: "Answers wholesale enquiries from the price list", instructions: "Answer wholesale questions using the knowledge base. Flag orders over 100 units to the owner.",
  tools: ["list_products", "crm_find_contacts", "crm_add_note", "consult_agent"], keywords: ["wholesale", "bulk order"], ...over });

beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner, "Brand A");
  other = await seedWorkspace(owner, "Brand B");
  prompts = []; reply = "Wholesale answer.";
  setModelFactory((p, model) => new MockLanguageModelV4({
    provider: p.kind, modelId: model,
    doGenerate: async (opts) => { prompts.push(JSON.stringify(opts.prompt)); return { content: [{ type: "text", text: reply }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }; },
  }));
});
afterEach(() => setModelFactory(null));
const withProvider = (w = ws) => createProvider(w, owner, { kind: "ollama", label: "Local", lightModel: "small", strongModel: "big", isPaid: false });
const make = (handle = "wholesale", over: Partial<AgentConfigT> = {}) => createCustom(ws, owner, { handle, name: "Wholesale Desk", icon: "📦", color: "#A78BFA", config: cfg(over) });

describe("natural-language creation", () => {
  it("drafts with the AI Engine when configured (unknown tools removed) and falls back to a labelled template otherwise", async () => {
    const t = await draftFromDescription({ workspaceId: ws, tz: "UTC", userId: owner }, "Answer wholesale enquiries about our products, friendly and brief, and look up customers");
    expect(t.source).toBe("template");
    expect(t.note).toBeTruthy();
    expect(t.draft.config.tools).toEqual(expect.arrayContaining(["list_products", "crm_find_contacts"]));
    expect(t.draft.config.personality.tone).toBe("friendly");
    expect(t.draft.config.tools.every((x) => allowedCustomTools().includes(x))).toBe(true);
    await withProvider();
    reply = JSON.stringify({ handle: "Wholesale Desk", name: "Wholesale Desk", icon: "📦", role: "Wholesale enquiries", tone: "direct", traits: ["precise"], instructions: "Answer wholesale questions from the price list only.",
      tools: ["list_products", "schedule_post", "made_up_tool"], keywords: ["wholesale"], tier: "light" });
    const a = await draftFromDescription({ workspaceId: ws, tz: "UTC", userId: owner }, "Answer wholesale enquiries about our products");
    expect(a.source).toBe("ai");
    expect(a.draft.handle).toBe("wholesale-desk");
    expect(a.draft.config.tools).toEqual(["list_products"]);
    expect(await q1(`SELECT 1 FROM custom_agents`)).toBeNull(); // drafting saves nothing
  });
});

describe("configuration, versions and permissions", () => {
  it("refuses forbidden tools, built-in handles, unknown models; versions every change; rollback keeps history; syncs the agent budget", async () => {
    await expect(make("wholesale", { tools: ["schedule_post"] })).rejects.toMatchObject({ code: "TOOL_NOT_ALLOWED" });
    expect(allowedCustomTools()).not.toEqual(expect.arrayContaining(["schedule_post"]));
    expect(allowedCustomTools().some((t) => ["pause_autonomous_publishing", "bot_configure"].includes(t))).toBe(false);
    await expect(make("scout")).rejects.toThrow(/built-in agent/);
    await expect(make("wholesale", { modelRef: "nope:model" })).rejects.toMatchObject({ code: "MODEL_UNKNOWN" });
    const a = await make();
    expect(a).toMatchObject({ status: "draft", current_version: 1 });
    await expect(make()).rejects.toMatchObject({ code: "HANDLE_TAKEN" });
    expect(await q1(`SELECT daily_tokens FROM ai_limits WHERE workspace_id=$1 AND scope='agent' AND scope_key=$2`, [ws, `custom:${a.id}`])).toMatchObject({ daily_tokens: "50000" });
    const b = await updateCustom(ws, owner, a.id, { config: cfg({ instructions: "Version two instructions for wholesale questions only." }), note: "v2" });
    expect(b.current_version).toBe(2);
    const c = await rollback(ws, owner, a.id, 1);
    expect(c.current_version).toBe(3);
    expect(c.config.instructions).toBe(a.config.instructions);
    expect((await versions(ws, a.id)).map((v) => v.version)).toEqual([3, 2, 1]);
    expect((await versions(ws, a.id))[0]!.note).toBe("Rolled back to version 1");
    await expect(updateCustom(other, owner, a.id, { name: "Hijack" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("does not activate an agent that only duplicates a built-in agent", async () => {
    const copy = cfg({ tools: AGENTS.scout.tools.filter((t) => allowedCustomTools().includes(t)), keywords: ["trend", "competitor"], instructions: "Do research like Scout does." });
    expect(overlapReport(copy)[0]).toMatchObject({ agent: "scout", verdict: "redundant" });
    const dup = await createCustom(ws, owner, { handle: "scout-two", name: "Scout Two", icon: "🔭", color: "#A78BFA", config: copy });
    await expect(setStatus(ws, owner, dup.id, "active")).rejects.toMatchObject({ code: "REDUNDANT" });
    const ok = await make();
    expect((await setStatus(ws, owner, ok.id, "active")).status).toBe("active");
  });
});

describe("Guardian integration", () => {
  it("custom agents use only their own configured tools, in their own brand, and stop when archived", async () => {
    const a = await make();
    await setStatus(ws, owner, a.id, "active");
    const key = `custom:${a.id}`;
    expect(await resolveAgent(ws, key)).toMatchObject({ name: "Wholesale Desk" });
    expect(await resolveAgent(other, key)).toBeNull();
    expect((await executeTool(tctx(key), "list_products", {})).status).toBe("ok");
    expect(await executeTool(tctx(key), "daily_report", {})).toMatchObject({ status: "denied" });
    expect(await executeTool(tctx(key), "schedule_post", {})).toMatchObject({ status: "denied" });
    expect(await executeTool(tctx(key, other), "list_products", {})).toMatchObject({ status: "denied" });
    await q(`UPDATE custom_agent_versions SET config = jsonb_set(config, '{tools}', '["list_products","schedule_post"]') WHERE agent_id=$1`, [a.id]);
    expect(await executeTool(tctx(key), "schedule_post", {})).toMatchObject({ status: "denied" }); // catalogue enforced even if the stored config is tampered with
    await setStatus(ws, owner, a.id, "archived");
    expect(await executeTool(tctx(key), "list_products", {})).toMatchObject({ status: "denied" });
  });
});

describe("knowledge base and playground", () => {
  it("retrieves relevant knowledge, runs only read tools in the playground, tests a chosen version, and records runs", async () => {
    await withProvider();
    expect(chunk("a".repeat(2000)).length).toBe(3);
    const a = await make();
    await addKnowledge(ws, owner, a.id, { title: "Price list", content: "Wholesale pricing: 20% discount on orders over 50 units.\n\nShipping is free above 100 units." });
    await addKnowledge(ws, owner, a.id, { title: "Returns", content: "Returns accepted within 30 days." });
    await updateCustom(ws, owner, a.id, { config: cfg({ instructions: "Version two: always answer in one sentence for wholesale." }) });
    const r = await runCustom({ workspaceId: ws, tz: "UTC", userId: owner }, a.id, { messages: [{ role: "user", content: "What discount do wholesale orders get?" }], trigger: "playground", version: 1 });
    expect(r.text).toBe("Wholesale answer.");
    expect(r.version).toBe(1);
    expect(r.knowledge).toContain("Price list");
    expect(r.withheldTools).toEqual(["crm_add_note"]);
    expect(prompts.at(-1)).toContain("20% discount");
    expect(prompts.at(-1)).not.toContain("Version two");
    expect(await q1(`SELECT r.trigger, r.version, r.status, u.agent FROM custom_agent_runs r JOIN ai_usage u ON u.agent=$2 WHERE r.agent_id=$1 LIMIT 1`, [a.id, `custom:${a.id}`])).toMatchObject({ trigger: "playground", version: 1, status: "ok" });
    await expect(runCustom({ workspaceId: ws, tz: "UTC", userId: owner }, a.id, { messages: [{ role: "user", content: "hi" }], trigger: "arena" })).rejects.toMatchObject({ code: "AGENT_DRAFT" });
  });
});

describe("duplication and import/export", () => {
  it("exports with knowledge, imports into another brand as a draft without unknown tools or models, and duplicates", async () => {
    const a = await make();
    await addKnowledge(ws, owner, a.id, { title: "FAQ", content: "We ship worldwide." });
    const doc = await exportCustom(ws, a.id);
    expect(doc).toMatchObject({ format: "torch-agent-export/1", agent: { handle: "wholesale" }, knowledge: [{ title: "FAQ" }] });
    const tampered = { ...doc, config: { ...doc.config, tools: [...doc.config.tools, "schedule_post", "unknown_tool"], modelRef: "x:y" } };
    const ws2 = other;
    const imp = await (async () => { const { importCustom: run } = await import("@/agents/custom"); return run(ws2, owner, JSON.parse(JSON.stringify(tampered))); })();
    expect(imp.droppedTools).toEqual(["schedule_post", "unknown_tool"]);
    expect(imp.modelCleared).toBe(true);
    expect(imp.agent).toMatchObject({ status: "draft", handle: "wholesale" });
    expect(await q1(`SELECT count(*)::int n FROM knowledge_docs WHERE workspace_id=$1`, [ws2])).toMatchObject({ n: 1 });
    await expect(importCustom(ws, owner, { format: "other" })).rejects.toThrow();
    const d = await duplicate(ws, owner, a.id, "wholesale-eu");
    expect(d).toMatchObject({ handle: "wholesale-eu", name: "Wholesale Desk (copy)", status: "draft" });
    expect(await q1(`SELECT count(*)::int n FROM knowledge_docs WHERE agent_id=$1`, [d.id])).toMatchObject({ n: 1 });
  });
});

describe("Arena, Team, Debate, @mentions and consultation", () => {
  it("joins the Arena only when active, answers directly when mentioned alone, joins Team with built-ins, and can be consulted", async () => {
    await withProvider();
    const a = await make();
    const item = (await searchMentions({ workspaceId: ws, userId: owner }, "whole")).find((i) => i.id === `custom:${a.id}`);
    expect(item).toMatchObject({ available: false, reason: "Draft: activate it in Agent Builder" });
    await setStatus(ws, owner, a.id, "active");
    const conv = await createConversation(ws, owner);
    const mention = { type: "agent" as const, id: `custom:${a.id}` };
    const t1 = await prepareTurn(ws, conv, { text: "Price for 60 units?", mentions: [mention] }, owner);
    expect(t1.custom).toMatchObject({ handle: "wholesale" });
    await q(`UPDATE messages SET status='complete' WHERE id=$1`, [t1.assistantMessageId]);
    const t2 = await prepareTurn(ws, conv, { text: "Plan a wholesale push", mentions: [mention, { type: "agent", id: "scout" }] }, owner);
    expect(t2.mode).toBe("team");
    expect(t2.customs.map((c) => c.handle)).toEqual(["wholesale"]);
    expect(t2.route.reason).toContain("Wholesale Desk (custom)");
    await q(`UPDATE messages SET status='complete' WHERE id=$1`, [t2.assistantMessageId]);
    const { runTeam } = await import("@/agents/collab");
    const out = await runTeam({ workspaceId: ws, tz: "UTC", userId: owner }, ["scout"], [{ role: "user", content: "Plan a wholesale push" }], "", t2.assistantMessageId, [], t2.customs);
    expect(out.map((c) => c.label ?? c.agent)).toEqual(expect.arrayContaining(["Wholesale Desk (custom)", "scout"]));
    const consult = await executeTool(tctx("scout"), "consult_agent", { custom: "wholesale", question: "What is the bulk discount?" });
    expect(consult).toMatchObject({ status: "ok" });
    await updateCustom(ws, owner, a.id, { config: cfg({ collaboration: { ...defaultConfig().collaboration, consult: false } }) });
    expect(await executeTool(tctx("scout"), "consult_agent", { custom: "wholesale", question: "What is the bulk discount?" })).toMatchObject({ status: "unavailable" });
    await setStatus(ws, owner, a.id, "archived");
    await expect(prepareTurn(ws, conv, { text: "again", mentions: [mention] }, owner)).rejects.toMatchObject({ code: "MENTION_UNAVAILABLE" });
  });
});
