import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1 } from "@/lib/db";
import { createProvider, setBudget } from "@/ai/config";
import { setModelFactory } from "@/ai/providers";
import { createMission, dispatchMissions, getMission, missionAction, planMission, stepMission, validatePlan } from "@/agents/missions";
import { pickTeam, runDebate, runTeam } from "@/agents/collab";
import { recallMemory, remember } from "@/agents/memory";
import { buildAgentContext, compressConversation } from "@/agents/context";
import { createConversation } from "@/agents/conversations";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED models only. The mock answers by call type (plan, review, compression, task) based on the prompt.
const usage = (i = 100, o = 50) => ({ inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: o, text: o, reasoning: undefined } });
const reply = (text: string, i?: number, o?: number) => ({ content: [{ type: "text" as const, text }], finishReason: { unified: "stop" as const, raw: undefined }, usage: usage(i, o), warnings: [] });
const PLAN = { tasks: [
  { key: "t1", agent: "scout", title: "Research trends", instructions: "Find trends", dependsOn: [] },
  { key: "t2", agent: "creative", title: "Draft hooks", instructions: "Write hooks", dependsOn: [] },
  { key: "t3", agent: "tracker", title: "Set up measurement", instructions: "Measure", dependsOn: ["t1", "t2"] },
], notes: "Research and drafting in parallel." };
const REVIEW = { summary: "Research and drafts done; no growth measured yet.", metrics: [{ metric: "More Reel views", status: "unknown", evidence: "No metrics yet" }], nextFocus: "Publish approved drafts" };

let owner: string, ws: string;
let active = 0, maxActive = 0;
/** The fake model answers only once this many calls overlap (or after 5 s), so slow machines cannot hide or fake parallel work. */
let together = 1;
let failAgent: string | null = null;
let planOverride: unknown = null;
const prompts: string[] = [];

beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  active = 0; maxActive = 0; together = 1; failAgent = null; planOverride = null; prompts.length = 0;
  await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "s", strongModel: "b", isPaid: false });
  setModelFactory((p, m) => new MockLanguageModelV4({ provider: p.kind, modelId: m, doGenerate: async (opts) => {
    const all = JSON.stringify(opts.prompt);
    prompts.push(all);
    if (all.includes("You are planning run")) return reply(JSON.stringify(planOverride ?? PLAN), 300, 200);
    if (all.includes("Review a mission run")) return reply(JSON.stringify(REVIEW), 400, 150);
    if (all.includes("You compress conversation history")) return reply(JSON.stringify({ summary: "Owner sells a money book; prefers Instagram Reels.", facts: [{ kind: "preference", content: "Owner prefers Instagram Reels over LinkedIn posts" }] }));
    active++; maxActive = Math.max(maxActive, active);
    for (let i = 0; i < 500 && maxActive < together; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 40));
    active--;
    const who = /You are (Commander|Scout|Creative|Boost|Tracker|Publisher|Guardian)/.exec(all)?.[1]?.toLowerCase();
    if (failAgent && who === failAgent) throw new Error("model crashed");
    return reply(`${who} result`);
  } }));
});
afterEach(() => setModelFactory(null));

const jobs = (id: string) => q<{ task_identifier: string }>(`SELECT task_identifier FROM graphile_worker.jobs WHERE key=$1`, [`mission:${id}`]);
async function runToEnd(id: string) {
  await planMission(id);
  for (let i = 0; i < 10; i++) { const r = await stepMission(id); if (r.done || (!r.ran && (await q1<{ status: string }>(`SELECT status FROM missions WHERE id=$1`, [id]))!.status !== "active")) break; }
}

describe("Mission Mode", () => {
  it("plans with Commander, runs independent tasks in parallel and dependent ones after, then reviews", async () => {
    const conv = await createConversation(ws, owner);
    const id = await createMission(ws, owner, { objective: "Grow Instagram Reels views this month", successMetrics: ["More Reel views"], conversationId: conv });
    expect(await jobs(id)).toEqual([{ task_identifier: "mission_plan" }]);
    await planMission(id);
    expect((await q1<{ status: string }>(`SELECT status FROM missions WHERE id=$1`, [id]))!.status).toBe("active");
    together = 2;
    const first = await stepMission(id);
    expect(first.ran).toBe(2); // t1 and t2 together
    expect(maxActive).toBe(2);
    const second = await stepMission(id);
    expect(second.ran).toBe(1); // t3 after its inputs
    expect(prompts.at(-1)).toContain("scout result"); // dependency results are shared with t3
    expect((await stepMission(id)).done).toBe(true);
    const d = await getMission(ws, id);
    expect(d.mission.status).toBe("completed");
    expect(d.mission.outcome).toContain("no growth measured yet");
    expect(d.tasks.map((t) => [t.seq, t.agent, t.status])).toEqual([[1, "scout", "done"], [2, "creative", "done"], [3, "tracker", "done"]]);
    expect(d.usage.tokens).toBeGreaterThan(0);
    expect(await q1(`SELECT agent, mission_id FROM messages WHERE conversation_id=$1`, [conv])).toEqual({ agent: "commander", mission_id: id });
    expect((await recallMemory(ws, "Instagram Reels views mission")).map((m) => m.kind)).toContain("result");
  });
  it("rejects invalid plans: forward dependencies, unassigned agents; trims to the task limit", () => {
    expect(() => validatePlan({ tasks: [{ key: "t1", agent: "scout", title: "a", instructions: "a", dependsOn: ["t2"] }, { key: "t2", agent: "scout", title: "b", instructions: "b", dependsOn: [] }] }, { max_tasks: 6, agents: [] })).toThrow(/not an earlier task/);
    expect(() => validatePlan({ tasks: [{ key: "t1", agent: "boost", title: "a", instructions: "a", dependsOn: [] }] }, { max_tasks: 6, agents: ["scout"] })).toThrow(/not assigned/);
    expect(validatePlan(PLAN as never, { max_tasks: 2, agents: [] })).toHaveLength(2);
  });
  it("a failing task is retried once, then fails; its dependents are skipped; the mission still finishes honestly", async () => {
    failAgent = "creative";
    const id = await createMission(ws, owner, { objective: "Grow Instagram Reels views this month" });
    await runToEnd(id);
    const d = await getMission(ws, id);
    expect(d.tasks.map((t) => [t.agent, t.status, t.attempts])).toEqual([["scout", "done", 1], ["creative", "failed", 2], ["tracker", "skipped", 0]]);
    expect(d.mission.status).toBe("completed");
    expect(d.mission.outcome).toMatch(/Draft hooks \(Creative\): failed/);
  });
  it("pauses (not fails) when no AI provider is available, and tells the owner", async () => {
    await q(`UPDATE ai_providers SET enabled=false`);
    const id = await createMission(ws, owner, { objective: "Grow Instagram Reels views this month" });
    await planMission(id);
    expect(await q1(`SELECT status, last_error FROM missions WHERE id=$1`, [id])).toMatchObject({ status: "paused", last_error: expect.stringMatching(/No AI provider/) });
    expect(await q1(`SELECT kind FROM notifications WHERE entity_id=$1`, [id])).toEqual({ kind: "mission_paused" });
  });
  it("emergency stop pauses missions and stops new runs (deterministic, no model call)", async () => {
    const id = await createMission(ws, owner, { objective: "Grow Instagram Reels views this month", everyHours: 24 });
    await q(`UPDATE system_settings SET value='{"stopped": true}' WHERE key='global_stop'`);
    try {
      await planMission(id);
      expect(await q1(`SELECT status, last_error FROM missions WHERE id=$1`, [id])).toEqual({ status: "paused", last_error: "Emergency stop is active" });
      expect(prompts).toHaveLength(0);
      expect(await dispatchMissions(new Date(Date.now() + 86400_000 * 3))).toEqual({ started: 0, recovered: 0, ended: 0 });
    } finally {
      await q(`UPDATE system_settings SET value='{"stopped": false}' WHERE key='global_stop'`);
    }
  });
  it("enforces the per-run token limit by skipping remaining tasks", async () => {
    const id = await createMission(ws, owner, { objective: "Grow Instagram Reels views this month", maxTokensPerRun: 1000 });
    await planMission(id); // plan alone uses 500 tokens
    await q(`UPDATE ai_usage SET input_tokens=900 WHERE mission_id=$1`, [id]);
    await stepMission(id);
    const d = await getMission(ws, id);
    expect(d.tasks.every((t) => t.status === "skipped")).toBe(true);
    expect(d.events.some((e) => e.kind === "limit")).toBe(true);
    expect(d.mission.status).toBe("failed"); // nothing completed: reported as failed, not success
  });
  it("recovers tasks interrupted by a worker crash and missions whose job was lost", async () => {
    const id = await createMission(ws, owner, { objective: "Grow Instagram Reels views this month" });
    await planMission(id);
    await q(`UPDATE mission_tasks SET status='running', started_at=now() - interval '20 minutes' WHERE seq=1`);
    await q(`SELECT graphile_worker.remove_job($1)`, [`mission:${id}`]);
    await q(`UPDATE missions SET updated_at=now() - interval '20 minutes' WHERE id=$1`, [id]);
    expect((await dispatchMissions()).recovered).toBe(1);
    expect(await jobs(id)).toEqual([{ task_identifier: "mission_step" }]);
    await stepMission(id);
    expect((await q1<{ status: string; error: string }>(`SELECT status, error FROM mission_tasks WHERE mission_id=$1 AND seq=1`, [id]))).toMatchObject({ status: "done" });
  });
  it("recurring missions schedule the next run until the end date; owner controls work", async () => {
    const id = await createMission(ws, owner, { objective: "Weekly growth check across my accounts", everyHours: 24, endsAt: new Date(Date.now() + 5 * 86400_000).toISOString() });
    await runToEnd(id);
    const m = await q1<{ status: string; next_run_at: Date; run_no: number }>(`SELECT status, next_run_at, run_no FROM missions WHERE id=$1`, [id]);
    expect(m!.status).toBe("active");
    expect(m!.next_run_at.getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
    expect((await dispatchMissions(new Date(Date.now() + 25 * 3600_000))).started).toBe(1);
    expect(await q1(`SELECT status, run_no FROM missions WHERE id=$1`, [id])).toEqual({ status: "planning", run_no: 2 });
    expect(prompts.length).toBeGreaterThan(0);
    await missionAction(ws, owner, id, "pause");
    expect(await jobs(id)).toEqual([]);
    await missionAction(ws, owner, id, "resume");
    expect(await jobs(id)).toEqual([{ task_identifier: "mission_plan" }]);
    await missionAction(ws, owner, id, "cancel");
    expect(await q1(`SELECT status FROM missions WHERE id=$1`, [id])).toEqual({ status: "cancelled" });
    const other = await seedWorkspace(owner, "Other");
    await expect(missionAction(other, owner, id, "resume")).rejects.toMatchObject({ status: 404 });
  });
  it("Commander's previous outcome feeds the next run's planning (campaign learning)", async () => {
    const id = await createMission(ws, owner, { objective: "Weekly growth check across my accounts", everyHours: 24 });
    await runToEnd(id);
    await dispatchMissions(new Date(Date.now() + 25 * 3600_000));
    await planMission(id);
    expect(prompts.filter((p) => p.includes("You are planning run 2")).at(-1)).toContain("no growth measured yet");
  });
});

describe("Team and Debate Arenas", () => {
  it("picks a team from routing with sensible defaults", () => {
    expect(pickTeam("Research trends then write a caption", [], "team").sort()).toEqual(["boost", "creative", "scout"]);
    expect(pickTeam("x", ["tracker", "boost"], "debate")).toEqual(["tracker", "boost"]);
    expect(pickTeam("x", ["commander" as never, "scout"], "debate")).toHaveLength(2);
  });
  it("team members work in parallel and store structured contributions", async () => {
    const conv = await createConversation(ws, owner);
    const msg = (await q1<{ id: string }>(`INSERT INTO messages(conversation_id, workspace_id, role, agent, status) VALUES ($1,$2,'assistant','commander','streaming') RETURNING id`, [conv, ws]))!.id;
    together = 3;
    const out = await runTeam({ workspaceId: ws, tz: "UTC", userId: owner, conversationId: conv }, ["scout", "creative", "boost"], [{ role: "user", content: "How do I grow?" }], "ctx", msg);
    expect(out.map((c) => [c.agent, c.kind, c.content])).toEqual([["scout", "finding", "scout result"], ["creative", "finding", "creative result"], ["boost", "finding", "boost result"]]);
    expect(maxActive).toBe(3);
    expect((await q1<{ contributions: unknown[] }>(`SELECT contributions FROM messages WHERE id=$1`, [msg]))!.contributions).toHaveLength(3);
  });
  it("debate: proposals, then critiques that see the other proposals", async () => {
    const conv = await createConversation(ws, owner);
    const msg = (await q1<{ id: string }>(`INSERT INTO messages(conversation_id, workspace_id, role, agent, status) VALUES ($1,$2,'assistant','commander','streaming') RETURNING id`, [conv, ws]))!.id;
    const out = await runDebate({ workspaceId: ws, tz: "UTC", userId: owner, conversationId: conv }, ["boost", "creative"], [{ role: "user", content: "Paid or organic?" }], "ctx", msg);
    expect(out.map((c) => `${c.agent}:${c.kind}`)).toEqual(["boost:proposal", "creative:proposal", "boost:critique", "creative:critique"]);
    expect(prompts.filter((p) => p.includes("round 2") && p.includes("You are Boost"))[0]).toContain("creative result");
  });
});

describe("Memory and context", () => {
  it("deduplicates, retrieves only relevant memories, and always includes pinned ones", async () => {
    await remember(ws, { kind: "preference", content: "Owner prefers Instagram Reels over LinkedIn posts", source: "owner" });
    expect((await remember(ws, { kind: "preference", content: "owner prefers instagram reels over linkedin posts!", source: "agent" })).duplicate).toBe(true);
    await remember(ws, { kind: "business", content: "The book Money Mechanics costs 15 USD", source: "owner", pinned: true });
    await remember(ws, { kind: "finding", content: "YouTube Shorts about budgeting trend in Lagos", source: "bot" });
    const r = await recallMemory(ws, "Which Instagram format should I use for reels?", 5);
    expect(r.map((m) => m.content)).toEqual(["The book Money Mechanics costs 15 USD", "Owner prefers Instagram Reels over LinkedIn posts"]);
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM agent_memories`))!.n).toBe(3);
    const other = await seedWorkspace(owner, "Other");
    expect(await recallMemory(other, "Instagram reels")).toEqual([]);
  });
  it("compresses long conversations into a summary plus durable facts; context stays within budget", async () => {
    const conv = await createConversation(ws, owner);
    for (let i = 0; i < 20; i++) await q(`INSERT INTO messages(conversation_id, workspace_id, role, agent, content) VALUES ($1,$2,$3,$4,$5)`, [conv, ws, i % 2 ? "assistant" : "user", i % 2 ? "tracker" : null, `message ${i} about reels`]);
    expect(await compressConversation(ws, conv)).toBe(true);
    expect(await q1(`SELECT summary FROM conversations WHERE id=$1`, [conv])).toEqual({ summary: "Owner sells a money book; prefers Instagram Reels." });
    expect((await recallMemory(ws, "instagram reels preference"))[0]!.content).toBe("Owner prefers Instagram Reels over LinkedIn posts");
    expect(await compressConversation(ws, conv)).toBe(false); // only 12 recent messages left unsummarised
    const { context } = await buildAgentContext(ws, "reels plan", conv);
    expect(context).toContain("Summary of earlier conversation");
    expect(context).toContain("Owner prefers Instagram Reels");
    expect(context.length).toBeLessThanOrEqual(6100);
  });
  it("mission planning is refused by the AI budget like any other call", async () => {
    await setBudget(ws, owner, { dailyTokenLimit: 10, monthlyTokenLimit: 100, dailyCostLimitUsd: null, monthlyCostLimitUsd: null, maxOutputTokens: 64 });
    const id = await createMission(ws, owner, { objective: "Grow Instagram Reels views this month" });
    await planMission(id);
    expect(await q1(`SELECT status, last_error FROM missions WHERE id=$1`, [id])).toMatchObject({ status: "paused", last_error: expect.stringMatching(/AI token limit would be exceeded/) });
  });
});
