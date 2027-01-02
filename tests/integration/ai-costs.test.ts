import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APICallError, tool } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { createProvider, deleteLimit, listLimits, listProviders, setBudget, setLimit } from "@/ai/config";
import { costReport, jobOf, studioOf } from "@/ai/costs";
import { restSeconds } from "@/ai/health";
import { engineGenerate, engineStream } from "@/ai/engine";
import { setModelFactory } from "@/ai/providers";
import { decideApproval, executeTool, listApprovals } from "@/agents/guardian";
import { quickAnswer, quickFor } from "@/agents/quick";
import { runAgent } from "@/agents/run";
import { recordConsent, segmentContacts, upsertContact } from "@/domain/customers";
import { channelAction, setupChannel } from "@/messaging/core";
import { check } from "@/workflows/service";
import { agentGaps, describeWorkflow, gapsOf, withoutIdle, withReports } from "@/workflows/honest";
import type { DefinitionT } from "@/workflows/definition";
import "@/agents/tools-ops";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// Every model here is a scripted one inside this process. No real provider is called and nothing is sent.
const usage = (i = 100, o = 20, cached = 0) => ({ inputTokens: { total: i, noCache: i - cached, cacheRead: cached, cacheWrite: undefined }, outputTokens: { total: o, text: o, reasoning: undefined } });
const say = (t: string, cached = 0) => ({ content: [{ type: "text" as const, text: t }], finishReason: { unified: "stop" as const, raw: undefined }, usage: usage(100, 20, cached), warnings: [] });
const use = (name: string, input: unknown) => ({ content: [{ type: "tool-call" as const, toolCallId: `c${Math.random()}`, toolName: name, input: JSON.stringify(input) }], finishReason: { unified: "tool-calls" as const, raw: undefined }, usage: usage(), warnings: [] });
const down = (statusCode = 503, message = "overloaded") => new APICallError({ message, url: "x", requestBodyValues: {}, statusCode });
type Out = ReturnType<typeof say> | ReturnType<typeof use> | Error;
let owner: string, ws: string, seen: { who: string; tools: string[]; prompt: string }[], act: (who: string, n: number) => Out;
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Styles"); seen = []; act = () => say("Hello");
  const next = (who: string, o: { tools?: { name: string }[]; prompt: unknown }) => { seen.push({ who, tools: (o.tools ?? []).map((t) => t.name), prompt: JSON.stringify(o.prompt) }); const r = act(who, seen.length); if (r instanceof Error) throw r; return r; };
  setModelFactory((p) => new MockLanguageModelV4({
    provider: p.kind, modelId: "m", doGenerate: async (o) => next(p.label, o as never),
    doStream: async (o) => {
      const r = next(p.label, o as never), c = r.content[0]!;
      const parts = c.type === "text" ? [{ type: "text-start" as const, id: "1" }, ...c.text.split(/(?<= )/).map((delta) => (delta === "BREAK" ? { type: "error" as const, error: down() } : { type: "text-delta" as const, id: "1", delta })), { type: "text-end" as const, id: "1" }] : [c];
      return { stream: simulateReadableStream({ chunks: [{ type: "stream-start" as const, warnings: [] }, ...parts, { type: "finish" as const, finishReason: r.finishReason, usage: r.usage }] as never[], initialDelayInMs: null, chunkDelayInMs: null }) };
    },
  }));
});
afterEach(() => setModelFactory(null));
const provider = (label: string, priority: number, more = {}) => createProvider(ws, owner, { kind: "ollama", label, lightModel: "m", strongModel: "m", isPaid: false, priority, fallbackAllowed: true, ...more });
const call = (more = {}) => ({ workspaceId: ws, purpose: "chat", agent: "sales", userId: owner, tier: "light" as const, system: "s", messages: [{ role: "user" as const, content: "hi" }], ...more });
const ctx = () => ({ workspaceId: ws, tz: "Africa/Lagos", userId: owner });
const customer = async (name: string, boughtDaysAgo: number | null, more = "") => {
  const { contact } = await upsertContact(ws, "user:x", { email: `${name}@example.com`, name }, "owner"); await recordConsent(ws, "user:x", contact.id, { channel: "email", purpose: "marketing", status: "granted", source: "shop form", evidence: "Ticked the box" });
  if (boughtDaysAgo !== null) await q(`INSERT INTO open_orders(workspace_id, number, contact_id, status, currency, subtotal, created_by, paid_at, test) VALUES ($1,$2,$3,'paid','NGN',500000,'user:x',now() - make_interval(days => $4),$5)`, [ws, `O-${name}`, contact.id, boughtDaysAgo, more === "test"]); return contact.id;
};

describe("when a model fails", () => {
  const step = () => { let n = 0; return { ran: () => n, tools: { save: tool({ description: "Saves", inputSchema: z.object({}), execute: async () => { n++; return { saved: "ORDER-7" }; } }) } }; };
  it("a streamed answer goes on with another allowed model, knows what was done, and does nothing twice", async () => {
    await provider("First", 1); await provider("Second", 2); const s = step(); let done = "";
    act = (who, n) => (who === "Second" ? say("Saved as ORDER-7") : n === 1 ? use("save", {}) : down());
    const r = await engineStream(call({ tools: s.tools, maxSteps: 4 }), { onDone: (x) => { done = `${x.text}|${x.providerLabel}|${x.fellBack}|${x.usage.inputTokens}`; } }); let text = ""; for await (const p of r.textStream) text += p; await r.consumeStream();
    expect(text).toBe("Saved as ORDER-7"); expect(done).toBe("Saved as ORDER-7|Second|true|200"); expect(s.ran()).toBe(1); expect(seen.at(-1)!.prompt).toContain("ORDER-7"); expect(await (r.toTextStreamResponse().text())).toBe(text);
  });
  it("words that were already shown are not taken back or repeated by another model", async () => {
    await provider("First", 1); await provider("Second", 2); act = () => say("Half an BREAK"); let failed = "";
    const r = await engineStream(call(), { onFail: (m) => { failed = m; } }); let text = ""; for await (const p of r.textStream) text += p; await r.consumeStream(); expect(text).toBe("Half an "); expect(failed).toMatch(/First failed/); expect(new Set(seen.map((x) => x.who))).toEqual(new Set(["First"]));
  });
  it("a busy model rests and goes last, longer each time; a success ends it; a budget never moves on", async () => {
    await provider("First", 1); await provider("Second", 2); act = (who) => (who === "First" ? down() : say("ok")); await engineGenerate(call()); seen = []; await engineGenerate(call()); expect(seen.map((x) => x.who)).toEqual(["Second"]);
    expect(await q1(`SELECT count(*)::int n FROM ai_model_health WHERE rest_until > now()`)).toEqual({ n: 1 }); expect([1, 2, 3, 9].map((n) => restSeconds(n))).toEqual([30, 60, 120, 600]); expect(restSeconds(1, true)).toBe(3600);
    await q(`UPDATE ai_model_health SET rest_until=now()`); act = () => say("ok"); await engineGenerate(call()); expect(seen.at(-1)!.who).toBe("First");
    await setBudget(ws, owner, { dailyTokenLimit: 1, monthlyTokenLimit: 1, dailyCostLimitUsd: null, monthlyCostLimitUsd: null, maxOutputTokens: 100 }); seen = []; await expect(engineGenerate(call())).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED" }); expect(seen).toEqual([]);
  });
  it("stops after a fixed number of tries when every model is busy", async () => { await provider("First", 1); await provider("Second", 2); act = () => down(); await expect(engineGenerate(call())).rejects.toMatchObject({ code: "AI_PROVIDER_FAILED" }); expect(seen.length).toBeLessThanOrEqual(8); }, 60_000);
});

describe("an agent", () => {
  it("gets only the tools that fit, can open another one, and never does the same change twice", async () => {
    await provider("First", 1); const id = await customer("Bisi", null), note = { contactId: id, note: "Likes red" };
    act = (_, n) => (n === 1 ? use("more_tools", { names: ["crm_add_note", "launch_missile"] }) : n <= 3 ? use("crm_add_note", note) : say("I have saved the note."));
    const r = await runAgent(ctx(), { agent: "crm", messages: [{ role: "user", content: "Which customers stopped buying?" }], maxSteps: 5 });
    expect(seen[0]!.tools.length).toBeLessThanOrEqual(10); expect(seen[0]!.tools).toEqual(expect.arrayContaining(["crm_segment_preview", "more_tools"])); expect(seen[0]!.tools).not.toContain("crm_add_note"); expect(seen[1]!.tools).toContain("crm_add_note"); expect(seen[1]!.tools).not.toContain("launch_missile");
    expect(await q1(`SELECT count(*)::int n FROM agent_tool_calls WHERE tool='crm_add_note' AND status='ok'`)).toEqual({ n: 1 }); expect(r.text).toBe("I have saved the note.");
  });
  it("is corrected when it claims something it did not do", async () => { await provider("First", 1); act = () => say("I have sent the message to all customers."); const r = await runAgent(ctx(), { agent: "sales", messages: [{ role: "user", content: "Tell them" }] }); expect(r.text).toMatch(/nothing was saved, sent or changed/); });
});

describe("customers who stopped buying", () => {
  it("are found by their last paid purchase, never by a practice order", async () => {
    await customer("late", 90); await customer("fresh", 5); await customer("never", null); await customer("practice", 90, "test");
    const names = async (r: object) => (await segmentContacts(ws, r)).map((c) => c.name).sort(); expect(await names({ notBoughtForDays: 60 })).toEqual(["late"]); expect(await names({ boughtWithinDays: 30 })).toEqual(["fresh"]);
    const id = (await segmentContacts(ws, { notBoughtForDays: 60 }))[0]!.id; await q(`UPDATE open_orders SET paid_at=NULL WHERE contact_id=$1`, [id]); expect(await names({ notBoughtForDays: 60 })).toEqual([]);
  });
  it("get one message only after the owner approved exactly these words and this group", async () => {
    await setupChannel(ws, owner, { channel: "email", displayName: "Ada", fromEmail: "hi@ada.example", postalAddress: "12 Marina Road, Lagos" }); await channelAction(ws, owner, "email", "verify"); await channelAction(ws, owner, "email", "ready"); await customer("late", 90); await customer("fresh", 5);
    const input = { name: "Come back", rules: { notBoughtForDays: 60 }, subject: "We miss you", body: "Hi {{first_name|there}}, new gowns are in." }, m = { ...ctx(), agent: "mail" };
    expect((await executeTool(m, "mail_send_group", input)).status).toBe("needs_approval"); expect(await q(`SELECT 1 FROM message_campaigns`)).toEqual([]);
    const a = (await listApprovals(ws))[0]!; await decideApproval(ws, owner, a.id, "approve", "Africa/Lagos"); const c = await q1<{ id: string; status: string }>(`SELECT id, status FROM message_campaigns`); expect(["scheduled", "sending", "running", "sent"]).toContain(c!.status);
    expect((await executeTool(m, "mail_send_group", { ...input, rules: { notBoughtForDays: 30 } })).status).toBe("needs_approval"); expect(await executeTool(m, "mail_send_group", { ...input, rules: { notBoughtForDays: 700 } })).toMatchObject({ status: "ok", result: { summary: "Nobody fits now, so nothing was sent" } }); expect((await executeTool(m, "wa_send_group", { name: "x", rules: {}, template: "none" })).status).toBe("denied");
  });
});

describe("a workflow and what is said about it", () => {
  const def = (steps: object[], more = {}) => ({ goal: "g", agent: "mail", trigger: { kind: "schedule", days: [1], time: "09:00" }, steps, onFail: [], limits: { steps: 100, tokens: 50000, runsPerDay: 50 }, ...more }) as unknown as DefinitionT, asked = "Every Monday send a message to customers who have not bought for 60 days";
  const send = (rules: object) => ({ kind: "tool", id: "send", title: "Win them back", tool: "mail_send_group", input: { name: "Back", rules, subject: "We miss you", body: "Hi {{first_name|there}}" } });
  it("is told from its steps", () => {
    const text = describeWorkflow(def([send({ notBoughtForDays: 60 })])); expect(text).toMatch(/^Every Monday at 09:00 Torch asks for your yes, then: Send an email to a group \(customers who bought before, but not in the last 60 days\)\. It runs without AI/); expect(gapsOf(def([send({ notBoughtForDays: 60 })]), asked)).toEqual([]);
  });
  it("names what is missing", () => {
    const all = (steps: object[], w = asked) => gapsOf(def(steps), w).join("|");
    expect(all([send({})])).toMatch(/notBoughtForDays/); expect(all([{ kind: "tool", id: "f", title: "Find", tool: "crm_segment_preview", input: {} }, send({ notBoughtForDays: 60 })])).toMatch(/no later step uses/);
    expect(all([{ kind: "tool", id: "c", title: "Campaign", tool: "mail_create_campaign", input: { name: "x", templateId: "{{trigger.x}}" } }])).toMatch(/does not say which customers.*never asks to send/s);
    expect(all([{ kind: "agent", id: "w", title: "Write", agent: "mail", task: "Write a birthday greeting", answer: "text" }, { ...send({ notBoughtForDays: 60 }), input: { name: "B", rules: { notBoughtForDays: 60 }, subject: "Hi", body: "{{steps.w.text}}" } }])).toMatch(/same words every time/);
    expect(agentGaps("Books visits and answers on WhatsApp", ["stock_levels"])).toHaveLength(2);
  });
  it("shows ready reports instead of raw data, and says when a date or a question was lost", () => {
    const look = { kind: "tool", id: "w", title: "Look", tool: "customers_waiting", input: {} }, tell = { kind: "tool", id: "t", title: "Show", tool: "tell_owner", input: { title: "Waiting", text: "Still waiting: {{steps.w.data}}" } };
    expect(withReports([look, tell] as never)).toEqual([{ ...tell, input: { title: "Waiting", text: "Still waiting:", reports: ["customers_waiting"] } }]);
    const judge = { kind: "agent", id: "j", title: "Judge", task: "{{steps.w.data}}", answer: "text" }; expect(withReports([look, judge, tell] as never)).toHaveLength(3); expect(withoutIdle([look, send({})] as never)).toHaveLength(1); expect(withoutIdle([look] as never)).toHaveLength(1);
    expect(gapsOf(def([send({})]), "Send a greeting on the first of January").join()).toMatch(/means a date/); expect(gapsOf(def([send({})], { trigger: { kind: "date", on: "01-01", time: "09:00" } }), "Send a greeting on the first of January")).toEqual([]); expect(gapsOf(def([tell]), "Every Monday ask me if I want to reorder").join()).toMatch(/no step asks.*raw data/s); expect(gapsOf(def([send({ notBoughtForDays: 60 })]), `${asked}, but ask me first`)).toEqual([]);
  });
  it("is refused for a wrong value beside a reference, or for a field that no answer has", async () => {
    const t = (body: string, name = "Bad Name!") => def([{ kind: "tool", id: "a", title: "Find", tool: "crm_segment_preview", input: { rules: {} } }, { kind: "tool", id: "b", title: "Text", tool: "mail_draft_template", input: { name, category: "marketing", subject: "s", body } }], { agent: "mail" });
    await expect(check(ws, t("{{steps.a.data.count}}") as never)).rejects.toThrow(/Text/); await expect(check(ws, t("{{steps.a.data.phones}}", "good_name") as never)).rejects.toThrow(/does not exist/);
  });
});

describe("work that needs no model", () => {
  it("answers plain questions from the records, through the Guardian, and leaves the rest to the agent", async () => {
    const r = (await quickAnswer(ctx(), "Abeg, who dey owe me money?"))!; expect(r).toMatchObject({ agent: "sales", text: "Nobody owes you money right now. No invoice is open." }); expect(await q1(`SELECT tool, status FROM agent_tool_calls`)).toEqual({ tool: "invoice_list", status: "ok" });
    for (const x of ["What is running low?", "Which customers are waiting for a reply?", "What bills must I pay this week?"]) expect((await quickAnswer(ctx(), x))?.text, x).toMatch(/Nothing|No /);
    for (const x of ["Who owes me money and why do they never pay?", "Remind everybody who owes me", "Who is waiting outside?", "What should I sell?", "Write who owes me in Yoruba"]) expect(quickFor(x), x).toBeUndefined(); expect(await q(`SELECT 1 FROM ai_usage`)).toEqual([]);
  });
  it("a workflow tells the owner each morning without a model, and only what its agent may see", async () => {
    const input = { title: "Good morning", reports: ["who_owes_me", "low_stock", "customers_waiting", "bills_to_pay", "best_sellers"] }, r = await executeTool({ ...ctx(), agent: "commander" }, "tell_owner", input); expect(r.status, JSON.stringify(r)).toBe("ok");
    expect((await q1<{ message: string }>(`SELECT message FROM notifications ORDER BY created_at DESC LIMIT 1`))!.message).toMatch(/^Good morning\nNobody owes you money[\s\S]*Nothing is running low[\s\S]*No customer is waiting[\s\S]*No bill[\s\S]*Nothing was sold/); expect((await executeTool({ ...ctx(), agent: "support" }, "tell_owner", { title: "Hi", reports: ["best_sellers"] })).status).toBe("error"); expect(await q(`SELECT 1 FROM ai_usage`)).toEqual([]);
  });
  it("only these files may ask a model: a schedule, a bot, a report or a sum is ordinary software", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));
    const asks = walk("src").filter((f) => /\b(engineGenerate|engineObject|engineStream|runAgent|streamAgent|runCustom|meterAudio)\(/.test(fs.readFileSync(f, "utf8"))).sort();
    expect(asks).toEqual([/* new ad texts, only when the person taps */ "src/ads/ads.ts", "src/agents/collab.ts", "src/agents/context.ts", "src/agents/custom.ts", "src/agents/evolve.ts", "src/agents/missions.ts", "src/agents/planner.ts", "src/agents/run.ts", "src/agents/tests.ts", "src/agents/tools-ops.ts", "src/ai/compare.ts", "src/ai/engine.ts", "src/app/api/arena/conversations/[id]/messages/route.ts", "src/app/api/builder/route.ts", /* one comment for one credit, only when the person taps */ "src/career/credits.ts", "src/domain/prepared.ts", "src/domain/site-ai.ts", /* one answer, only when the person taps */ "src/listen/listen.ts", "src/messaging/voice.ts", /* what the fixed rules do not understand, only after the person switched it on */ "src/rise/coach.ts", "src/workflows/run.ts"]);
  });
});

describe("what it costs", () => {
  it("stops one person at a limit for each person, and not Torch's own work", async () => {
    await provider("First", 1); await setLimit(ws, owner, { scope: "user", scopeKey: "*", dailyTokens: 200, monthlyTokens: null, dailyCostUsd: null, monthlyCostUsd: null }); await expect(engineGenerate(call({ maxOutputTokens: 500 }))).rejects.toThrow(/Your user daily AI token limit/); await engineGenerate(call({ userId: null, maxOutputTokens: 500 }));
    await expect(setLimit(ws, owner, { scope: "user", scopeKey: ws, dailyTokens: 1, monthlyTokens: null, dailyCostUsd: null, monthlyCostUsd: null })).rejects.toMatchObject({ status: 404 }); const l = await listLimits(ws); expect(l).toHaveLength(1); await deleteLimit(ws, owner, l[0]!.id);
  });
  it("reports by job, studio and person from the meter, with what the provider had remembered", async () => {
    await provider("Paid", 1, { isPaid: true, priceInPerMTok: 0.3, priceOutPerMTok: 2.5 }); act = () => say("ok", 60); await engineGenerate(call()); await engineGenerate(call({ purpose: "prepare_chat", agent: "support", userId: null })); await engineGenerate(call({ agent: "scout" }));
    const r = await costReport(ws), one = (100 * 0.3 + 20 * 2.5) / 1e6; expect((await listProviders(ws)).length).toBe(1); expect(r.cost).toBeCloseTo(3 * one, 8); expect(r.cachedShare).toBeCloseTo(0.6); expect(r.pace).toBeNull(); expect(r.limit).toBeNull();
    expect(Object.fromEntries(r.jobs.map((j) => [j.key, j.asks]))).toEqual({ arena: 2, chats: 1 }); expect(Object.fromEntries(r.studios.map((j) => [j.key, j.asks]))).toEqual({ business: 2, growth: 1 }); expect(r.people.map((p) => p.asks).sort()).toEqual([1, 2]); expect(r.people.some((p) => p.name === "Torch by itself")).toBe(true);
    expect([jobOf("mission_task"), jobOf("builder_plan"), studioOf("mission_task", "seo"), studioOf("chat", "commander"), studioOf("voice_note", null)]).toEqual(["missions", "builder", "growth", "both", "business"]);
  });
});
