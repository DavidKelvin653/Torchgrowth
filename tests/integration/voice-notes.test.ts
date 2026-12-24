import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { usageTotals } from "@/ai/engine";
import { encryptSecret } from "@/lib/crypto";
import { keyAad } from "@/ai/providers";
import { autoReply, saveAutoRules } from "@/messaging/auto-reply";
import { receiveInbound, threadMessages } from "@/messaging/inbox";
import { mediaPath } from "@/messaging/meta";
import { KINDS } from "@/messaging/questions";
import { confidence, saveVoice, transcribeNotes, voiceDraft } from "@/messaging/voice";
import { trackProduct } from "@/orders/stock";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED speech server and a synthetic tone. These tests prove our handling. They say nothing about how well a real model hears Nigerian English or Pidgin.
let server: http.Server, answer: { code: number; body: unknown } = { code: 200, body: {} }, hits: { path: string; auth?: string; raw: string }[] = [], base = "", tone: Buffer, long: Buffer;
beforeAll(async () => {
  const make = (s: number) => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `sine=frequency=300:duration=${s}`, "-c:a", "libopus", "-b:a", "8k", "-f", "ogg", "pipe:1"], { maxBuffer: 1e8 });
  tone = make(30); long = make(330);
  server = http.createServer((req, res) => { const parts: Buffer[] = []; req.on("data", (d) => parts.push(d)); req.on("end", () => { hits.push({ path: req.url!, auth: req.headers.authorization, raw: Buffer.concat(parts).toString("latin1") }); if (answer.code === 0) return void req.socket.destroy(); res.writeHead(answer.code, { "content-type": "application/json" }); res.end(JSON.stringify(answer.body)); }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => { server.close(); });
let ws: string, owner: string, provider: string;
const word = (token: string, p = 0.98) => ({ token, logprob: Math.log(p) }), said = (words: [string, number?][]) => ({ text: words.map((w) => w[0]).join("").trim(), logprobs: words.map((w) => word(w[0], w[1])) });
beforeEach(async () => {
  hits = []; answer = { code: 200, body: said([["How"], [" much"], [" is"], [" the"], [" bag"]]) };
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion", "UTC");
  provider = (await q1<{ id: string }>(`INSERT INTO ai_providers(workspace_id, kind, label, base_url, light_model, strong_model, is_paid) VALUES ($1,'openai','My OpenAI',$2,'m','m',true) RETURNING id`, [ws, base]))!.id;
  await q(`UPDATE ai_providers SET api_key_ciphertext=$2 WHERE id=$1`, [provider, encryptSecret("sk-simulated-voice-key", keyAad(provider)).ciphertext]);
  await trackProduct(ws, `user:${owner}`, { name: "Leather bag", price: 4_500_000, options: [{ name: "", quantity: 2 }] });
});
const on = (o: object = {}) => saveVoice(ws, owner, { on: true, providerId: provider, model: "gpt-4o-mini-transcribe", pricePerMinute: 0.01, ...o });
const cap = (usd: number) => q(`INSERT INTO ai_budgets(workspace_id, daily_cost_limit_usd) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET daily_cost_limit_usd=$2`, [ws, usd]);
async function note(data = tone, phone = "+2348030000001") {
  const r = await receiveInbound(ws, "whatsapp", phone, "[Voice note]", { simulated: false, name: "Bola Ade", externalId: phone, media: { kind: "audio", id: "x" } });
  const m = (await q1<{ id: string }>(`UPDATE inbox_messages SET media_state='ready', media_type='audio/ogg' WHERE thread_id=$1 RETURNING id`, [r.threadId]))!, f = mediaPath(ws, m.id);
  mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, data);
  return { id: m.id, get: async () => (await threadMessages(ws, r.threadId)).find((x) => x.id === m.id)! };
}

describe("writing out voice notes", () => {
  it("counts no cost when it failed before anything was sent", async () => {
    await on(); await q(`UPDATE ai_providers SET api_key_ciphertext='broken' WHERE id=$1`, [provider]); const n = await note(); await transcribeNotes();
    expect((await n.get()).transcript_state).toBe("failed"); expect(hits).toHaveLength(0); expect((await usageTotals(ws)).monthCost).toBe(0);
  });
  it("is off until the owner chooses a provider and its price, and uses only that provider", async () => {
    const n = await note(); expect(await transcribeNotes()).toBe(0); expect(hits).toHaveLength(0); expect((await n.get()).transcript_state).toBeNull();
    await expect(on({ pricePerMinute: null })).rejects.toThrow(/one minute costs/); await expect(on({ model: null })).rejects.toThrow(/speech model/);
    const other = await seedWorkspace(owner, "Other"); await expect(saveVoice(other, owner, { on: true, providerId: provider, model: "x", pricePerMinute: 1 })).rejects.toThrow();
    await on(); expect(await transcribeNotes()).toBe(1); expect(await transcribeNotes()).toBe(0);
    expect(hits).toHaveLength(1); expect(hits[0]).toMatchObject({ path: "/v1/audio/transcriptions", auth: "Bearer sk-simulated-voice-key" }); expect(hits[0]!.raw).toContain("logprobs");
    expect(await n.get()).toMatchObject({ transcript: "How much is the bag", transcript_state: "ready", transcript_clear: true, body: "[Voice note]" });
    expect((await usageTotals(ws)).monthCost).toBeCloseTo(0.005, 4); // 30 seconds at $0.01 a minute
  });
  it("stops at the spending limit, at the emergency stop, and on a very long recording", async () => {
    await on({ pricePerMinute: 1 }); await cap(0.4);
    const a = await note(); expect(await transcribeNotes()).toBe(0); expect(hits).toHaveLength(0); expect((await a.get()).transcript_note).toMatch(/spending limit/);
    await cap(100); await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop','{"stopped":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
    const b = await note(tone, "+2348030000002"); expect(await transcribeNotes()).toBe(0); expect((await b.get()).transcript_state).toBeNull(); await q(`UPDATE system_settings SET value='{"stopped":false}' WHERE key='global_stop'`);
    expect(await transcribeNotes()).toBe(1); const c = await note(long, "+2348030000003"); expect(await transcribeNotes()).toBe(0); expect(hits).toHaveLength(1); expect((await c.get()).transcript_note).toMatch(/Longer than 5 minutes/);
  });
  it("tries again when nothing answered, but not when the provider refused, and never shows the key", async () => {
    await on(); const a = await note(); answer = { code: 0, body: null };
    for (let i = 0; i < 5; i++) await transcribeNotes();
    expect(hits).toHaveLength(3); expect(await a.get()).toMatchObject({ transcript_state: "failed", transcript_note: "My OpenAI did not answer" });
    expect((await usageTotals(ws)).monthCost).toBeCloseTo(0.015, 4); // it may have been charged, so it counts
    answer = { code: 401, body: { error: { message: "bad key sk-simulated-voice-key" } } }; const b = await note(tone, "+2348030000002"); await transcribeNotes(); await transcribeNotes();
    expect(hits).toHaveLength(4); expect((await b.get()).transcript_note).toBe("My OpenAI refused the key"); expect((await usageTotals(ws)).monthCost).toBeCloseTo(0.015, 4);
  });
  it("marks what the model was unsure about, word by word, sentence by sentence, or all of it", () => {
    expect(confidence(said([["I"], [" want"], [" fif", 0.9], ["teen", 0.3], [" bags"]]))).toMatchObject({ clear: false, parts: [{ t: "I want", u: false }, { t: " fifteen", u: true }, { t: " bags", u: false }] });
    expect(confidence({ text: "Good morning. Abeg.", segments: [{ text: "Good morning.", avg_logprob: -0.1 }, { text: " Abeg.", avg_logprob: -1.2 }] })).toMatchObject({ clear: false, parts: [{ u: false }, { t: " Abeg.", u: true }] });
    expect(confidence({ text: "Hello there" })).toMatchObject({ clear: false, known: false, parts: [{ t: "Hello there", u: true }] });
    expect(confidence({ text: "", logprobs: [] })).toMatchObject({ clear: false });
  });
  it("prepares a reply that repeats amounts, dates and addresses back, and never sends one by itself", async () => {
    expect(await voiceDraft(ws, "Bola Ade", "bring two bags to Allen Avenue on Friday", true)).toBe("Hello Bola, thank you for your voice note. To be sure I have the details right, I heard: “bring two bags to Allen Avenue on Friday” Is that correct?");
    expect(await voiceDraft(ws, null, "abeg I wan see the bag", false)).toMatch(/could not hear all of it/);
    expect(await voiceDraft(ws, null, "I love this shop", true)).toBeNull();
    await saveAutoRules(ws, owner, { dailyLimit: 30, rules: KINDS.map((kind) => ({ kind, enabled: true, answer: "A confirmed answer" })) });
    expect(await voiceDraft(ws, "Bola", "How much is the bag", true)).toBe("Hello Bola, thank you for your voice note. Leather bag is ₦45,000.");
    await on(); const n = await note(); await transcribeNotes(); expect((await n.get()).transcript_clear).toBe(true); await autoReply(n.id);
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM outbound_messages`))!.n).toBe(0);
  });
});
