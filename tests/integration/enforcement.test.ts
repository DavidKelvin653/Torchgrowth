import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1 } from "@/lib/db";
import { createProvider, listProviders, setBudget, updateProvider } from "@/ai/config";
import { engineGenerate, releaseStaleReservations, usageTotals } from "@/ai/engine";
import { setModelFactory, type ProviderRow } from "@/ai/providers";
import { executeTool } from "@/agents/guardian";
import { runAgent } from "@/agents/run";
import { resetDb, seedConnection, seedOwner, seedWorkspace } from "../helpers";

// MVP 4 Phase C. SIMULATED models only (AI SDK MockLanguageModelV4).
const usage = (i: number, o: number) => ({ inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: o, text: o, reasoning: undefined } });
const text = (t: string, i = 20, o = 100) => ({ content: [{ type: "text" as const, text: t }], finishReason: { unified: "stop" as const, raw: undefined }, usage: usage(i, o), warnings: [] });
const toolCall = (name: string, input: unknown) => ({ content: [{ type: "tool-call" as const, toolCallId: `c${Math.random()}`, toolName: name, input: JSON.stringify(input) }], finishReason: { unified: "tool-calls" as const, raw: undefined }, usage: usage(30, 10), warnings: [] });

let owner: string, ws: string;
const calls: string[] = [];
let behaviour: (p: ProviderRow, n: number) => ReturnType<typeof text> | ReturnType<typeof toolCall> | Error = () => text("ok");
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  calls.length = 0;
  behaviour = () => text("ok");
  setModelFactory((p, m) => new MockLanguageModelV4({ provider: p.kind, modelId: m, doGenerate: async () => {
    calls.push(p.label);
    await new Promise((r) => setTimeout(r, 30));
    const r = behaviour(p, calls.length);
    if (r instanceof Error) throw r;
    return r;
  } }));
});
afterEach(() => setModelFactory(null));
const call = (over: Record<string, unknown> = {}) => engineGenerate({ workspaceId: ws, purpose: "t", tier: "light", system: "s", messages: [{ role: "user", content: "hi" }], ...over });
const paid = (over: Record<string, unknown> = {}) => createProvider(ws, owner, { kind: "openai", label: "Paid", apiKey: "k", lightModel: "m", strongModel: "m", isPaid: true, priceInPerMTok: 10, priceOutPerMTok: 30, ...over });

describe("atomic reservations and fail-closed costs", () => {
  it("refuses a paid model whose cost cannot be bounded, without calling it", async () => {
    await paid({ priceInPerMTok: null, priceOutPerMTok: null });
    await expect(call()).rejects.toMatchObject({ code: "AI_COST_UNKNOWN" });
    expect(calls).toHaveLength(0);
    expect(await q1(`SELECT status FROM ai_usage`)).toEqual({ status: "blocked" });
  });
  it("cost limits count in-flight reservations: concurrent calls can never exceed the daily spending limit", async () => {
    await paid();
    // (1000 for the answer + 4000 for thinking) × $30/M = $0.15 per call (+ tiny input); limit $0.35 → at most 2 in flight.
    await setBudget(ws, owner, { dailyTokenLimit: 10_000_000, monthlyTokenLimit: 100_000_000, dailyCostLimitUsd: 0.35, monthlyCostLimitUsd: null, maxOutputTokens: 1000 });
    behaviour = () => text("ok", 20, 5000); // uses its full allowance
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => call()));
    const okN = r.filter((x) => x.status === "fulfilled").length;
    expect(okN).toBeGreaterThanOrEqual(2);
    expect(okN).toBeLessThanOrEqual(2);
    expect((await usageTotals(ws)).dayCost).toBeLessThanOrEqual(0.35);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/daily AI spending limit would be exceeded/);
  });
  it("token limits hold under concurrency even when every call uses its whole reservation", async () => {
    await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "s", strongModel: "b", isPaid: false });
    await setBudget(ws, owner, { dailyTokenLimit: 3000, monthlyTokenLimit: 100000, dailyCostLimitUsd: null, monthlyCostLimitUsd: null, maxOutputTokens: 1000 });
    behaviour = () => text("ok", 100, 1000);
    await Promise.allSettled(Array.from({ length: 8 }, () => call()));
    expect((await usageTotals(ws)).dayTokens).toBeLessThanOrEqual(3000);
  });
});

describe("per-step reservations", () => {
  it("reserves before every step; after a finished step another allowed model goes on, and no tool runs twice", async () => {
    await createProvider(ws, owner, { kind: "ollama", label: "Primary", lightModel: "s", strongModel: "b", isPaid: false, priority: 1 });
    await createProvider(ws, owner, { kind: "ollama", label: "Backup", lightModel: "s", strongModel: "b", isPaid: false, priority: 2, fallbackAllowed: true });
    await seedConnection(ws);
    let backup = 0; behaviour = (p, n) => (p.label === "Backup" ? (backup++ ? text("Two bots") : toolCall("bots_status", {})) : n === 1 ? toolCall("bots_status", {}) : new APICallError({ message: "overloaded", url: "x", requestBodyValues: {}, statusCode: 503 }));
    const r = await runAgent({ workspaceId: ws, tz: "UTC", userId: owner }, { agent: "tracker", messages: [{ role: "user", content: "bots?" }], maxSteps: 3 });
    expect(r).toMatchObject({ providerLabel: "Backup", fellBack: true, steps: 3 }); expect(new Set(calls)).toEqual(new Set(["Primary", "Backup"]));
    expect((await q(`SELECT 1 FROM agent_tool_calls`)).length).toBe(1); // the backup asked for it again and got the result it already had
    const rows = await q<{ status: string }>(`SELECT status FROM ai_usage ORDER BY id`);
    expect(rows.map((x) => x.status)).toEqual(["ok", "error", "ok", "ok"]); // one row per step
  });
  it("a run that exhausts the budget mid-way is stopped before the next step", async () => {
    await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "s", strongModel: "b", isPaid: false });
    await setBudget(ws, owner, { dailyTokenLimit: 5000, monthlyTokenLimit: 100000, dailyCostLimitUsd: null, monthlyCostLimitUsd: null, maxOutputTokens: 1000 });
    behaviour = () => toolCall("bots_status", {});
    await expect(runAgent({ workspaceId: ws, tz: "UTC", userId: owner }, { agent: "tracker", messages: [{ role: "user", content: "bots?" }], maxSteps: 8 })).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED" });
    expect((await usageTotals(ws)).dayTokens).toBeLessThanOrEqual(5000);
    expect(calls.length).toBeLessThan(8);
  });
});

describe("unexpected usage suspends the provider", () => {
  it("usage above the reservation suspends the provider, alerts the owner and blocks further requests", async () => {
    await createProvider(ws, owner, { kind: "ollama", label: "Odd server", lightModel: "s", strongModel: "b", isPaid: false });
    behaviour = () => text("ok", 900_000, 50);
    await call();
    const [p] = await listProviders(ws);
    expect(p).toMatchObject({ enabled: false, suspended_reason: expect.stringMatching(/exceeded the maximum reserved/) });
    expect(await q1(`SELECT kind, severity FROM notifications WHERE kind='ai_provider_suspended'`)).toEqual({ kind: "ai_provider_suspended", severity: "danger" });
    expect(await q1(`SELECT actor, action FROM audit_events WHERE action='ai_provider.suspended'`)).toEqual({ actor: "system:guardian", action: "ai_provider.suspended" });
    await expect(call()).rejects.toMatchObject({ code: "AI_NOT_CONFIGURED" });
    await updateProvider(ws, owner, p!.id, { enabled: true });
    expect((await listProviders(ws))[0]).toMatchObject({ enabled: true, suspended_at: null });
  });
});

describe("limits by scope", () => {
  it("agent, mission, provider and installation-wide limits apply independently", async () => {
    const { id: provId } = await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "s", strongModel: "b", isPaid: false });
    await q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, daily_tokens) VALUES ($1,'agent','tracker',500)`, [ws]);
    await expect(call({ agent: "tracker" })).rejects.toThrow(/tracker's daily AI token limit/);
    await call({ agent: "scout" });
    await q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, daily_tokens) VALUES ($1,'provider',$2,100)`, [ws, provId]);
    await expect(call({ agent: "scout" })).rejects.toThrow(/Local's daily AI token limit/);
    await q(`DELETE FROM ai_limits`);
    await q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, daily_tokens) VALUES (NULL,'global','',100)`);
    await expect(call()).rejects.toThrow(/installation-wide daily AI token limit/);
  });
});

describe("Guardian hardening", () => {
  it("audit trail is append-only (detaching a deleted workspace is the only permitted change)", async () => {
    await q(`INSERT INTO audit_events(workspace_id, actor, action) VALUES ($1,'user:x','test.action')`, [ws]);
    await expect(q(`UPDATE audit_events SET action='tampered'`)).rejects.toThrow(/append-only/);
    await expect(q(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
    await q(`UPDATE audit_events SET workspace_id=NULL WHERE workspace_id=$1`, [ws]);
    expect(await q1(`SELECT action, workspace_id FROM audit_events WHERE actor='user:x'`)).toEqual({ action: "test.action", workspace_id: null });
  });
  it("per-agent daily action limits stop agents after N changes", async () => {
    const conn = await seedConnection(ws);
    await q(`INSERT INTO agent_settings(workspace_id, agent, daily_action_limit) VALUES ($1,'creative',1)`, [ws]);
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "creative" };
    expect((await executeTool(ctx, "create_post_draft", { connectionId: conn, caption: "First draft" })).status).toBe("ok");
    expect(await executeTool(ctx, "create_post_draft", { connectionId: conn, caption: "Second draft" })).toMatchObject({ status: "denied", error: expect.stringMatching(/limit of 1 actions/) });
    expect((await executeTool(ctx, "list_products", {})).status).toBe("ok"); // reads are not actions
  });
  it("reservations left by a stopped process are released", async () => {
    await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "s", strongModel: "b", isPaid: false });
    await q(`INSERT INTO ai_usage(workspace_id, purpose, status, reserved_tokens, created_at) VALUES ($1,'t','pending',90000, now())`, [ws]);
    expect((await usageTotals(ws)).dayTokens).toBe(90000); expect(await releaseStaleReservations()).toBe(0);
    // Only the start time changes, and it stays today, so this also holds just after midnight.
    await q(`UPDATE ai_usage SET created_at = greatest(now() - interval '1 hour', date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') WHERE workspace_id=$1`, [ws]);
    const minutes = (await q1<{ n: number }>(`SELECT floor(extract(epoch FROM now() - created_at) / 60)::int n FROM ai_usage WHERE workspace_id=$1`, [ws]))!.n;
    expect(await releaseStaleReservations(Math.min(30, minutes))).toBe(1);
    expect((await usageTotals(ws)).dayTokens).toBe(0);
  });
});
