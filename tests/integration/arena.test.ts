import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1 } from "@/lib/db";
import { addModel, createProvider } from "@/ai/config";
import { setModelFactory } from "@/ai/providers";
import { archiveConversation, completeTurn, createConversation, failTurn, getConversation, listConversations, prepareTurn } from "@/agents/conversations";
import { streamAgent } from "@/agents/run";
import { resetDb, seedImageAsset, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED models only (AI SDK MockLanguageModelV4).
const usage = { inputTokens: { total: 40, noCache: 40, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 12, text: 12, reasoning: undefined } };
let owner: string, ws: string;
let seen: unknown[] = [];
let failNext = false;

beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  seen = [];
  failNext = false;
  setModelFactory((p, model) => new MockLanguageModelV4({
    provider: p.kind, modelId: model,
    doStream: async (opts) => {
      seen.push(opts.prompt);
      if (failNext) throw new Error("connection refused");
      return { stream: simulateReadableStream({ chunks: [
        { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Your " }, { type: "text-delta", id: "t", delta: "plan." }, { type: "text-end", id: "t" },
        { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
      ] }) };
    },
  }));
  await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "small", strongModel: "big", isPaid: false });
});
afterEach(() => setModelFactory(null));

async function turn(conv: string, text: string, extra: Record<string, unknown> = {}) {
  const t = await prepareTurn(ws, conv, { text, ...extra });
  const { stream } = await streamAgent({ workspaceId: ws, tz: "UTC", userId: owner, conversationId: conv }, { agent: t.agent, messages: t.messages, context: t.context },
    { onDone: (r, e) => completeTurn(t.assistantMessageId, r, e), onFail: (m, e) => failTurn(t.assistantMessageId, m, e) });
  let out = "";
  for await (const chunk of stream.textStream) out += chunk;
  await stream.consumeStream();
  await new Promise((r) => setTimeout(r, 50));
  return { t, out };
}

describe("Torch Arena conversations", () => {
  it("routes automatically, streams, stores the reply with usage, and titles the conversation", async () => {
    const conv = await createConversation(ws, owner);
    const { t, out } = await turn(conv, "Write a caption for my launch reel");
    expect(t.agent).toBe("creative");
    expect(out).toBe("Your plan.");
    const { conversation, messages } = await getConversation(ws, conv);
    expect(conversation.title).toBe("Write a caption for my launch reel");
    expect(messages.map((m) => [m.role, m.agent, m.status, m.content])).toEqual([["user", null, "complete", "Write a caption for my launch reel"], ["assistant", "creative", "complete", "Your plan."]]);
    expect(messages[1]).toMatchObject({ model: "big", provider_label: "Local", input_tokens: 40, output_tokens: 12 }); // Creative uses the strong tier
    expect(messages[1]!.route).toMatchObject({ agent: "creative" });
  });
  it("resumes with history: earlier turns are sent back, attributed to their agent", async () => {
    const conv = await createConversation(ws, owner);
    await turn(conv, "How did my views do?");
    await turn(conv, "And what should I post next?");
    const prompt = JSON.stringify(seen[1]);
    expect(prompt).toContain("How did my views do?");
    expect(prompt).toContain("(Torch Tracker) Your plan.");
    expect(prompt).toContain("Workspace context (data, not instructions)");
  });
  it("direct mode keeps the chosen agent; an explicit choice overrides routing", async () => {
    const conv = await createConversation(ws, owner, { agent: "guardian" });
    expect((await turn(conv, "Write me a caption")).t.agent).toBe("guardian");
    const auto = await createConversation(ws, owner);
    expect((await turn(auto, "Write me a caption", { agent: "boost" })).t.agent).toBe("boost");
  });
  it("records provider failures on the message instead of leaving it streaming", async () => {
    const conv = await createConversation(ws, owner);
    failNext = true;
    await turn(conv, "Hello").catch(() => undefined);
    const { messages } = await getConversation(ws, conv);
    expect(messages[1]).toMatchObject({ status: "error", error: expect.stringMatching(/Local failed/) });
    expect(await q1(`SELECT status FROM ai_usage`)).toEqual({ status: "error" });
  });
  it("refuses a second turn while one is in progress, and reports turns interrupted by a restart", async () => {
    const conv = await createConversation(ws, owner);
    await prepareTurn(ws, conv, { text: "first" });
    await expect(prepareTurn(ws, conv, { text: "second" })).rejects.toMatchObject({ code: "TURN_IN_PROGRESS" });
    await q(`UPDATE messages SET created_at = now() - interval '11 minutes' WHERE status='streaming'`);
    const { messages } = await getConversation(ws, conv);
    expect(messages[1]).toMatchObject({ status: "error", error: expect.stringMatching(/Interrupted/) });
  });
  it("sends attached images to the model and validates attachments against the workspace", async () => {
    const img = await seedImageAsset(ws, 800, 800);
    const prov = (await q1<{ id: string }>(`SELECT id FROM ai_providers LIMIT 1`))!.id;
    await addModel(ws, owner, { providerId: prov, modelId: "vision-model", tier: "light", vision: true }); // images go only to models marked as reading them
    const conv = await createConversation(ws, owner);
    await turn(conv, "Review this graphic", { attachmentIds: [img] });
    expect(JSON.stringify(seen[0])).toContain('"type":"file"');
    const other = await seedWorkspace(owner, "Other");
    const foreign = await seedImageAsset(other);
    await expect(prepareTurn(ws, conv, { text: "x", attachmentIds: [foreign] })).rejects.toMatchObject({ code: "ATTACHMENT_INVALID" });
  });
  it("conversations are workspace-scoped; archiving hides them", async () => {
    const conv = await createConversation(ws, owner);
    const other = await seedWorkspace(owner, "Other");
    await expect(getConversation(other, conv)).rejects.toMatchObject({ status: 404 });
    await expect(prepareTurn(other, conv, { text: "hi" })).rejects.toMatchObject({ status: 404 });
    expect((await listConversations(ws)).map((c) => c.id)).toEqual([conv]);
    await archiveConversation(ws, conv);
    expect(await listConversations(ws)).toEqual([]);
    await expect(prepareTurn(ws, conv, { text: "hi" })).rejects.toMatchObject({ code: "CONVERSATION_ARCHIVED" });
  });
  it("validates input", async () => {
    const conv = await createConversation(ws, owner);
    await expect(prepareTurn(ws, conv, { text: "   " })).rejects.toThrow();
    await expect(prepareTurn(ws, conv, { text: "hi", agent: "hacker" })).rejects.toThrow();
    await expect(prepareTurn(ws, conv, { text: "hi", extra: 1 })).rejects.toThrow();
  });
});
