import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { createProvider, listLimits } from "@/ai/config";
import { engineGenerate, PARALLEL_CALLS, usageReport } from "@/ai/engine";
import { setModelFactory } from "@/ai/providers";
import { createCustom, defaultConfig, getCustom, runCustom, setStatus, updateCustom } from "@/agents/custom";
import { createDepartment, departmentReports, getDepartment, giveTask, listDepartments, runDepartment, setDepartment, TEMPLATES, updateDepartment } from "@/agents/departments";
import { applyImprovement, compare, discardImprovement, giveFeedback, improvementOf, startImprovement, sweepImprovements, writeImprovement } from "@/agents/evolve";
import { executeTool } from "@/agents/guardian";
import { dispatchMissions, getMission, missionAction, planMission, SPECIALISTS, stepMission } from "@/agents/missions";
import { listTests, saveTest, startTests, runTests, testState } from "@/agents/tests";
import "@/agents/tools-ops";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED: a scripted model. No AI provider is called.
let owner: string, ws: string, prompts: { system: string; user: string }[], say: { plan: () => unknown; task: () => string; better: () => unknown; judge: () => boolean; answer: (system: string) => string };
const task = (agent: string, title = "Look") => ({ key: "t1", agent, title, instructions: "Look and report", dependsOn: [] }), IMPROVED = "Answer price questions from the product list only. Always ask for the size.";
const BETTER = { summary: "It now asks for the size.", instructions: IMPROVED, role: "Answers price questions", objectives: [], keywords: [], removeTools: [], lighterModel: false, wantTools: [] as { id: string; why: string }[], wantStrongerModel: "" };
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner); prompts = [];
  say = { plan: () => ({ tasks: [task("scout")] }), task: () => "Found two shops.", better: () => BETTER, judge: () => true, answer: () => "The gown costs ₦20,000" };
  setModelFactory((p, m) => new MockLanguageModelV4({ provider: p.kind, modelId: m, doGenerate: async (o) => {
    const system = o.prompt.filter((x) => x.role === "system").map((x) => x.content).join("\n"), user = JSON.stringify(o.prompt.filter((x) => x.role === "user")); prompts.push({ system, user });
    const text = system.includes("You are planning run") ? JSON.stringify(say.plan()) : system.includes("Review a mission run") ? JSON.stringify({ summary: "Two shops fit.", metrics: [], nextFocus: "Write to them" }) : system.startsWith("You improve the instructions") ? JSON.stringify(say.better()) : system.startsWith("You check one answer") ? JSON.stringify({ met: say.judge(), why: "Rule" }) : user.includes("Your task (") ? say.task() : say.answer(system);
    return { content: [{ type: "text" as const, text }], finishReason: { unified: "stop" as const, raw: undefined }, usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } }, warnings: [] };
  } }));
  await createProvider(ws, owner, { kind: "ollama", label: "L", lightModel: "a", strongModel: "b", isPaid: false });
});
afterEach(() => setModelFactory(null));
const missionOf = async (d: string) => (await q1<{ id: string }>(`SELECT id FROM missions WHERE department_id=$1 ORDER BY every_hours IS NULL, created_at LIMIT 1`, [d]))!.id;
const work = async (m: string) => { await planMission(m); for (let i = 0; i < 6 && !(await stepMission(m)).done; i++); };
const dept = (o: object = {}) => createDepartment(ws, owner, { name: "Partners", goal: "Find shops that fit our gowns", ...o });
const agent = async (o: object = {}) => { const a = await createCustom(ws, owner, { handle: "price-desk", name: "Price Desk", icon: "✨", color: "#2DD4BF", config: { ...defaultConfig(), role: "Answers price questions", instructions: "Answer price questions from the product list only.", tools: ["list_products"], ...o } }); await setStatus(ws, owner, a.id, "active"); return a.id; };

describe("departments", () => {
  it("works by itself, keeps a report for every run, and says what it needs from the owner", async () => {
    const { id } = await dept({ notes: "Only Lagos and Abuja", measures: ["Shops found"] }), m = await missionOf(id); say.task = () => "Found two shops.\n**BLOCKED: Connect your email**"; await work(m);
    const d = await getDepartment(ws, id); expect(d.report).toMatchObject({ run_no: 1, status: "done", tasks_done: 1, tasks_total: 1, tokens: "450", blockers: [expect.stringContaining("Connect your email")] }); expect(d.work[0]).toMatchObject({ status: "active", every_hours: 24 });
    expect(prompts.filter((p) => p.user.includes("Only Lagos and Abuja")).length).toBe(2); await runDepartment(ws, owner, id); say.task = () => "Nothing new."; await work(m); expect((await departmentReports(ws, id)).map((r) => [r.run_no, r.blockers.length])).toEqual([[2, 0], [1, 1]]); expect(d.usedTokens).toBe(450);
  });
  it("gives tasks to every built-in agent and to the owner's own agents, by handle", async () => {
    for (const k of SPECIALISTS) { say.plan = () => ({ tasks: [task(k)] }); const { id } = await dept({ name: `D ${k}`, members: [k] }); expect(await planMission(await missionOf(id)), k).toEqual({ tasks: 1 }); await setDepartment(ws, owner, id, "archived"); }
    const a = await agent(); say.plan = () => ({ tasks: [task("@price-desk")] }); const { id } = await dept({ members: [`custom:${a}`] }), m = await missionOf(id); await work(m); const t = (await getMission(ws, m)).tasks[0]!; expect(t).toMatchObject({ agent: `custom:${a}`, agent_name: "Price Desk", status: "done" });
    expect(await q1(`SELECT trigger, latency_ms IS NOT NULL timed FROM custom_agent_runs WHERE agent_id=$1`, [a])).toEqual({ trigger: "mission", timed: true }); await setStatus(ws, owner, a, "archived"); expect((await getDepartment(ws, id)).people[0]).toMatchObject({ name: "Price Desk", gone: true });
    await runDepartment(ws, owner, id); expect(await planMission(m)).toEqual({ paused: true }); await expect(dept({ name: "X y", members: [`custom:${a}`] })).rejects.toThrow(/not active/);
  });
  it("shares one budget over all its work, warns once at each level, and goes on in the next month", async () => {
    const { id } = await dept({ monthlyTokens: 10_000 }), m = await missionOf(id); await q(`INSERT INTO ai_usage(workspace_id, purpose, status, input_tokens, mission_id) VALUES ($1,'x','ok',9900,$2)`, [ws, m]); expect(await planMission(m)).toEqual({ paused: true });
    const w = (await getDepartment(ws, id)).work[0]!; expect(w).toMatchObject({ status: "paused", last_error: expect.stringMatching(/department's monthly/) }); expect(w.resume_at!.getUTCDate()).toBe(1); const task1 = await giveTask(ws, owner, id, "Find one more shop in Lagos"); expect(await planMission(task1.missionId)).toEqual({ paused: true });
    expect(await q(`SELECT 1 FROM notifications WHERE kind='ai_limit'`)).toHaveLength(1); await dispatchMissions(); expect((await getMission(ws, m)).mission.status).toBe("paused"); await dispatchMissions(new Date(w.resume_at!.getTime() + 1000)); expect((await getMission(ws, m)).mission).toMatchObject({ status: "planning", resume_at: null });
    const other = await dept({ name: "Sales" }); expect(await planMission(await missionOf(other.id))).toEqual({ tasks: 1 }); expect((await listLimits(ws)).map((l) => l.name).sort()).toEqual(["Partners", "Sales"]); expect((await usageReport(ws)).byDepartment[0]!.name).toBe("Partners");
  });
  it("stops everything when it is paused or closed, and a pause by the owner is never undone by itself", async () => {
    const { id } = await dept(), m = await missionOf(id); await giveTask(ws, owner, id, "Find one more shop in Lagos"); await setDepartment(ws, owner, id, "paused"); expect((await q(`SELECT 1 FROM missions WHERE status<>'paused'`))).toHaveLength(0); await expect(giveTask(ws, owner, id, "Find one more shop")).rejects.toThrow(/paused/);
    await dispatchMissions(new Date(Date.now() + 40 * 86400_000)); expect((await getMission(ws, m)).mission.status).toBe("paused"); await setDepartment(ws, owner, id, "active"); expect((await getMission(ws, m)).mission.status).toBe("planning");
    await setDepartment(ws, owner, id, "archived"); expect(await listDepartments(ws)).toEqual([]); expect(await listLimits(ws)).toEqual([]); expect(await q(`SELECT 1 FROM missions WHERE status<>'cancelled'`)).toHaveLength(0);
  });
  it("tells departments what the others do, changes the running work, and refuses doubles", async () => {
    const a = await dept(); await work(await missionOf(a.id)); const b = await dept({ name: "Sales" }); await planMission(await missionOf(b.id)); expect(prompts.at(-1)!.user).toContain("- Partners: Look"); await expect(dept({ name: "partners" })).rejects.toThrow(/exists already/); expect(await q(`SELECT 1 FROM ai_limits`)).toHaveLength(2);
    await updateDepartment(ws, owner, a.id, { name: "Partners", goal: "Find schools that need uniforms", everyHours: 168, members: ["scout"], monthlyTokens: 20_000 }); expect((await getMission(ws, await missionOf(a.id))).mission).toMatchObject({ objective: "Find schools that need uniforms", every_hours: 168, agents: ["scout"] }); expect((await getDepartment(ws, a.id)).monthlyTokens).toBe(20_000);
    for (const t of TEMPLATES) await createDepartment(await seedWorkspace(owner), owner, { name: t.name, icon: t.icon, goal: t.goal, measures: t.measures, members: t.members });
  });
});

describe("limits of the engine", () => {
  const call = () => engineGenerate({ workspaceId: ws, purpose: "chat", tier: "light", system: "s", messages: [{ role: "user", content: "x" }], maxOutputTokens: 100 });
  it("lets only some calls of a brand run at once, and the others wait", async () => {
    await q(`INSERT INTO ai_usage(workspace_id, purpose, status) SELECT $1,'x','pending' FROM generate_series(1,$2)`, [ws, PARALLEL_CALLS]); let done = false; const p = call().then(() => { done = true; }); await new Promise((r) => setTimeout(r, 1500)); expect(done).toBe(false);
    await q(`UPDATE ai_usage SET status='ok' WHERE workspace_id=$1`, [ws]); await p; expect(done).toBe(true);
  });
  it("warns at 80 percent and again when nothing is left, once each", async () => {
    await call(); await q(`UPDATE ai_budgets SET daily_token_limit=10000 WHERE workspace_id=$1`, [ws]); await q(`INSERT INTO ai_usage(workspace_id, purpose, status, input_tokens) VALUES ($1,'x','ok',8500)`, [ws]); await call(); await call(); await q(`UPDATE ai_usage SET input_tokens=9990 WHERE input_tokens=8500`);
    await expect(call()).rejects.toThrow(/daily AI token limit/); await expect(call()).rejects.toThrow(); expect((await q<{ message: string }>(`SELECT message FROM notifications WHERE kind='ai_limit' ORDER BY created_at`)).map((x) => /80%/.test(x.message))).toEqual([true, false]);
  });
});

describe("better versions of an agent", () => {
  const ready = async (o: object = {}) => { say.better = () => ({ ...BETTER, ...o }); const a = await agent(); const { id } = await startImprovement(ws, owner, a, "Ask for the size", `user:${owner}`); return { a, id, result: await writeImprovement(id) }; };
  it("compares both versions and changes nothing until a person decides", async () => {
    const { a, id, result } = await ready(); expect(result).toBe("ready"); expect((await listTests(ws, a)).length).toBe(2); expect(await getCustom(ws, a)).toMatchObject({ current_version: 1, status: "active", config: { instructions: "Answer price questions from the product list only." } }); expect(prompts.some((p) => p.system.includes(IMPROVED))).toBe(true);
    await expect(startImprovement(ws, owner, a, "Something else entirely", "x")).rejects.toThrow(/Decide on that one/); expect(await applyImprovement(ws, owner, id)).toEqual({ version: 2, retest: false }); expect(await getCustom(ws, a)).toMatchObject({ current_version: 2, status: "active", config: { instructions: IMPROVED } }); expect((await testState(ws, a)).passed).toBe(true); await expect(applyImprovement(ws, owner, id)).rejects.toThrow(/cannot be used/);
  });
  it("never gives itself tools, a stronger model, independence or a budget; it only asks", async () => {
    const { a, id } = await ready({ wantTools: [{ id: "orders_list", why: "Customers ask about orders" }, { id: "publish_post", why: "x" }, { id: "nonsense", why: "x" }], wantStrongerModel: "Long questions", autonomy: "brand", budget: { dailyTokens: null } }), x = (await improvementOf(ws, a))!;
    expect(x.wants.map((w) => w.id)).toEqual(["orders_list", "strong"]); expect(x.config).toMatchObject({ tools: ["list_products"], tier: "light", autonomy: "brand", budget: { dailyTokens: 50_000 } }); await expect(applyImprovement(ws, owner, id, ["publish_post"])).rejects.toThrow(/not part/); expect((await improvementOf(ws, a))!.status).toBe("ready");
    expect(await applyImprovement(ws, owner, id, ["orders_list"])).toEqual({ version: 2, retest: true }); expect((await getCustom(ws, a)).config).toMatchObject({ tools: ["list_products", "orders_list"], tier: "light" }); expect((await testState(ws, a)).passed).toBe(false);
  });
  it("keeps the old version when the new one is worse, and says which test", async () => {
    const a = await agent(); await saveTest(ws, owner, a, { name: "Price", message: "How much?", checks: { mentions: ["20,000"], avoids: [], tool: "", rule: "", must: false } }); const r = await startTests(ws, owner, a); await runTests(r.runId); say.answer = (s) => (s.includes("Always ask") ? "Which size?" : "₦20,000");
    const { id } = await startImprovement(ws, owner, a, "Ask for the size", "x"); expect(await writeImprovement(id)).toBe("not_better"); expect((await improvementOf(ws, a))!.result).toMatchObject({ worse: ["Price"], ok: false }); await expect(applyImprovement(ws, owner, id)).rejects.toThrow(/cannot be used/);
    const c = (pass: boolean, must = false) => ({ score: pass ? 100 : 0, results: [{ testId: "1", name: "A", pass, must, why: "", answer: "", tools: [] }] }); expect(compare(c(false), c(true))).toEqual({ worse: [], solved: ["A"], ok: true }); expect(compare(c(false, true), c(false, true)).ok).toBe(false);
  });
  it("does not overwrite a newer edit, and can be thrown away", async () => {
    const { a, id } = await ready(); await updateCustom(ws, owner, a, { config: { ...(await getCustom(ws, a)).config, instructions: "Only answer in Yoruba, please, always." } }); await expect(applyImprovement(ws, owner, id)).rejects.toThrow(/changed after/); await discardImprovement(ws, owner, id); expect((await improvementOf(ws, a))!.status).toBe("discarded"); expect((await getCustom(ws, a)).current_version).toBe(2);
  });
  it("looks by itself after three bad answers, not for problems with the AI account, and once a week", async () => {
    const a = await agent(); await expect(startImprovement(ws, owner, a, "", "x")).rejects.toThrow(/Nothing went wrong/); await q(`INSERT INTO custom_agent_runs(workspace_id, agent_id, version, trigger, input, status, error, error_code) SELECT $1,$2,1,'arena','x','error','limit','AI_BUDGET_EXCEEDED' FROM generate_series(1,5)`, [ws, a]); expect(await sweepImprovements()).toBe(0);
    for (let i = 0; i < 3; i++) { await runCustom({ workspaceId: ws, tz: "UTC", userId: owner }, a, { messages: [{ role: "user", content: "How much?" }], trigger: "arena" }); const r = (await q1<{ id: string }>(`SELECT id FROM custom_agent_runs WHERE status='ok' AND feedback IS NULL`))!; await giveFeedback(ws, owner, r.id, false, "It forgot the size"); }
    expect(await sweepImprovements()).toBe(1); expect(await sweepImprovements()).toBe(0); const x = (await improvementOf(ws, a))!; expect(x).toMatchObject({ asked_by: "torch", evidence: { disliked: [{ note: "It forgot the size" }, {}, {}] } }); expect(await writeImprovement(x.id)).toBe("ready"); await discardImprovement(ws, owner, x.id); expect(await sweepImprovements()).toBe(0);
    expect((await q(`SELECT 1 FROM notifications WHERE kind='agent_improvement'`))).toHaveLength(1);
  });
});

describe("who may do it", () => {
  it("keeps brands apart, needs a manager, and agents only draft", async () => {
    const { id } = await dept(), a = await agent(), other = await seedWorkspace(owner); await startImprovement(ws, owner, a, "Ask for the size", "x"); const x = (await improvementOf(ws, a))!, m = await missionOf(id);
    for (const r of await Promise.allSettled([getDepartment(other, id), setDepartment(other, owner, id, "paused"), giveTask(other, owner, id, "Find one more shop"), applyImprovement(other, owner, x.id), discardImprovement(other, owner, x.id), startImprovement(other, owner, a, "Something new", "x"), missionAction(other, owner, m, "pause")])) expect(r.status).toBe("rejected");
    expect(await improvementOf(other, a)).toBeNull(); for (const op of ["create", "status", "task"]) expect(needed("/api/departments", "POST", op)).toBe("manager"); for (const op of ["improve.new", "improve.apply", "feedback"]) expect(needed("/api/builder", "POST", op)).toBe("manager");
    await discardImprovement(ws, owner, x.id); const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "commander" }; expect(await executeTool(ctx, "departments_overview", {})).toMatchObject({ status: "ok", result: { data: [{ name: "Partners" }] } }); expect(await executeTool(ctx, "agent_improve", { handle: "price-desk", wish: "Ask for the size first" })).toMatchObject({ status: "ok" }); expect((await getCustom(ws, a)).current_version).toBe(1);
  });
});
