import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { eraseContact } from "@/domain/customers";
import { dispatchQueue, reviewTemplate, saveTemplate, setupChannel } from "@/messaging/core";
import { listThreads, receiveInbound, reply, setThreadStatus, threadMessages } from "@/messaging/inbox";
import { fetchMedia, readMedia, syncTemplates } from "@/messaging/meta";
import { costSummary, followUpTick, openMinutes, saveInboxSettings, waitingTick } from "@/messaging/service";
import { whatsappEvent } from "@/messaging/webhooks";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED Meta server. These tests prove our behaviour, not Meta's.
let server: http.Server, mode: "ok" | "500" | "400" | "hang" = "ok", sent: { to: string; text?: { body: string } }[] = [], submitted: Record<string, unknown>[] = [], tpl = "APPROVED", fileUrl = "", base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ""; req.on("data", (d) => (raw += d)); req.on("end", () => {
      const p = new URL(req.url!, "http://x").pathname, json = (c: number, d: unknown) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(d)); };
      if (p.endsWith("/messages")) { if (mode === "hang") return void req.socket.destroy(); if (mode === "400") return json(400, { error: { message: "Recipient not allowed" } }); sent.push(JSON.parse(raw)); return mode === "500" ? json(500, {}) : json(200, { messages: [{ id: `wamid.${sent.length}.${randomUUID()}` }] }); }
      if (p.endsWith("/message_templates")) { if (req.method === "POST") { submitted.push(JSON.parse(raw)); return json(200, { id: "777", status: "PENDING", category: "UTILITY" }); } return json(200, { data: submitted.map((t) => ({ name: t.name, language: t.language, status: tpl, category: "UTILITY", rejected_reason: tpl === "REJECTED" ? "INVALID_FORMAT" : "NONE" })) }); }
      if (p === "/file") { res.writeHead(200); return res.end(Buffer.from("OggS voice")); }
      if (p.endsWith("/media-1")) return json(200, { url: fileUrl, mime_type: "audio/ogg; codecs=opus" });
      json(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; process.env.MESSAGING_API_BASE_OVERRIDE = base; process.env.MESSAGING_LIVE_ENABLED = "1"; resetEnvCache();
});
afterAll(() => { server.close(); delete process.env.MESSAGING_API_BASE_OVERRIDE; delete process.env.MESSAGING_LIVE_ENABLED; resetEnvCache(); });

const FROM = "2348030000001", settings = { waitMinutes: 15, openDays: [1, 2, 3, 4, 5, 6], opens: "09:00", closes: "18:00", followUpOn: false, followUpText: "Still need help with this?", rateMarketing: 80, rateUtility: 10, rateService: 10, monthlyLimit: null as number | null };
let ws: string, owner: string, ch: string;
beforeEach(async () => {
  mode = "ok"; sent = []; submitted = []; tpl = "APPROVED"; fileUrl = `${base}/file`;
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion");
  await setupChannel(ws, owner, { channel: "whatsapp", provider: "meta_cloud", displayName: "Ada", phoneDisplay: "+2348000000001", phoneNumberId: "123456", wabaId: "654321", apiKey: "EAAtesttoken", webhookSecret: "app-secret-123" });
  await q(`UPDATE messaging_channels SET status='ready', live_authorized_at=now() WHERE workspace_id=$1`, [ws]);
  ch = (await q1<{ id: string }>(`SELECT id FROM messaging_channels WHERE workspace_id=$1`, [ws]))!.id;
});
const hook = (value: object) => { const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "123456" }, contacts: [{ wa_id: FROM, profile: { name: "Bola Ade" } }], ...value } }] }] }); return whatsappEvent(ch, raw, `sha256=${createHmac("sha256", "app-secret-123").update(raw).digest("hex")}`); };
const say = (body: string, id: string = randomUUID()) => hook({ messages: [{ id, from: FROM, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }] });
const thread = async () => (await listThreads(ws))[0]!;
const alerts = (kind: string) => q<{ message: string; severity: string }>(`SELECT message, severity FROM notifications WHERE kind=$1 ORDER BY created_at, severity DESC`, [kind]);

describe("receiving", () => {
  it("stores 50 messages once each when Meta sends every one three times, partly at the same moment", async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `wamid.${i}`);
    await say("Hello", ids[0]);
    for (let i = 0; i < 50; i += 10) await Promise.all(ids.slice(i, i + 10).map((id, k) => say(`Message ${i + k}`, id)));
    for (const id of ids) await say("again", id); await Promise.all(ids.slice(0, 8).map((id) => say("again", id)));
    const t = await thread(), m = await threadMessages(ws, t.id);
    expect(m).toHaveLength(50); expect(new Set(m.map((x) => x.body)).size).toBe(50); expect(m.some((x) => x.simulated)).toBe(false);
  });
  it("ignores another number's messages, and a repeat never reopens a closed chat", async () => {
    await hook({ metadata: { phone_number_id: "999" }, messages: [{ id: "x", from: FROM, type: "text", text: { body: "hi" } }] }); expect(await listThreads(ws)).toHaveLength(0);
    await say("Hi", "a"); const t = await thread(); await setThreadStatus(ws, t.id, "closed"); await say("Hi", "a"); expect(await thread()).toMatchObject({ status: "closed", waiting_since: null });
  });
  it("fetches a voice note, only from Meta's servers, only for this brand, and erases it with the customer", async () => {
    await hook({ messages: [{ id: "v1", from: FROM, type: "audio", audio: { id: "media-1", mime_type: "audio/ogg" } }] });
    const t = await thread(), m = (await threadMessages(ws, t.id))[0]!;
    fileUrl = "https://evil.example/steal"; await fetchMedia(); await expect(readMedia(ws, m.id)).rejects.toThrow(/not found/);
    fileUrl = `${base}/file`; expect(await fetchMedia()).toBe(1); const f = await readMedia(ws, m.id); expect([f.type, f.data.toString()]).toEqual(["audio/ogg", "OggS voice"]);
    await expect(readMedia(await seedWorkspace(owner, "Other"), m.id)).rejects.toThrow(/not found/);
    await eraseContact(ws, "t", t.contact_id); await expect(readMedia(ws, m.id)).rejects.toThrow(/not found/);
  });
});

describe("sending", () => {
  const status = async () => (await q1<{ status: string; reason: string | null }>(`SELECT status, reason FROM outbound_messages ORDER BY queued_at DESC LIMIT 1`))!;
  it("joins quick replies into one message", async () => {
    await say("Hi"); const t = await thread(); await reply(ws, "user:x", t.id, "Yes"); await reply(ws, "user:x", t.id, "We have it in red"); await dispatchQueue();
    expect(sent).toHaveLength(1); expect(sent[0]!.text!.body).toBe("Yes\nWe have it in red"); expect((await thread()).waiting_since).toBeNull();
  });
  it.each(["500", "hang"] as const)("an unclear answer (%s) is shown and never sent again", async (how) => {
    await say("Hi"); await reply(ws, "user:x", (await thread()).id, "Yes"); mode = how; await dispatchQueue(); mode = "ok"; const n = sent.length;
    expect(await status()).toMatchObject({ status: "unclear" }); await dispatchQueue(); await dispatchQueue(); expect(sent).toHaveLength(n); expect(await alerts("message_unclear")).toHaveLength(1);
  });
  it("a stop in the middle of sending leaves an unclear message, not a second one", async () => {
    await say("Hi"); await reply(ws, "user:x", (await thread()).id, "Yes"); await q(`UPDATE outbound_messages SET status='sending', claimed_at=now() - interval '11 minutes'`);
    await dispatchQueue(); expect(sent).toHaveLength(0); expect((await status()).status).toBe("unclear");
  });
  it("a refused reply puts the customer back in the waiting list, with the reason in the chat", async () => {
    await say("Hi"); const t = await thread(); await reply(ws, "user:x", t.id, "Yes"); mode = "400"; await dispatchQueue();
    expect((await thread()).waiting_since).not.toBeNull(); expect((await threadMessages(ws, t.id)).at(-1)).toMatchObject({ status: "failed", reason: expect.stringMatching(/Recipient not allowed/) });
  });
  it("submits a template to Meta and follows Meta's decision", async () => {
    const { id } = await saveTemplate(ws, "t", { channel: "whatsapp", name: "order_ready", category: "utility", body: "Hello {{first_name}}, your order from {{brand}} is ready." });
    expect(await reviewTemplate(ws, owner, id)).toMatchObject({ status: "pending" });
    expect(submitted[0]).toMatchObject({ name: "order_ready", category: "UTILITY", components: [{ type: "BODY", text: "Hello {{1}}, your order from {{2}} is ready.", example: { body_text: [["Ada", "Our shop"]] } }] });
    const st = async () => (await q1<{ status: string }>(`SELECT status FROM message_templates WHERE id=$1`, [id]))!.status;
    await syncTemplates(ws); expect(await st()).toBe("approved"); tpl = "PAUSED"; await syncTemplates(ws); expect(await st()).toBe("rejected");
  });
});

describe("costs", () => {
  it("adds up what was sent, warns at 80%, and stops at the limit", async () => {
    await saveInboxSettings(ws, owner, { ...settings, monthlyLimit: 30 }); await say("Hi"); const t = await thread();
    for (let i = 0; i < 4; i++) { await reply(ws, "user:x", t.id, `Reply ${i}`); await dispatchQueue(); }
    expect(sent).toHaveLength(3); expect(await alerts("message_costs")).toHaveLength(1); expect(await costSummary(ws, "Africa/Lagos")).toMatchObject({ cost: 30, messages: 3, perChat: 30, limit: 30 });
    const id = (await q1<{ p: string }>(`SELECT provider_message_id p FROM outbound_messages WHERE status='sent' LIMIT 1`))!.p;
    await hook({ statuses: [{ id, status: "delivered", pricing: { billable: false, category: "service" } }] }); expect((await costSummary(ws, "Africa/Lagos")).cost).toBe(20);
    await expect(saveInboxSettings(ws, owner, { ...settings, rateService: null, monthlyLimit: 30 })).rejects.toThrow(/all three prices/);
  });
});

describe("waiting customers", () => {
  const h = { open_days: [1, 2, 3, 4, 5, 6], opens: "09:00:00", closes: "18:00:00" }, at = (s: string) => new Date(`${s}+01:00`);
  it("counts only opening hours", () => {
    expect(openMinutes(at("2026-12-23T10:00:00"), at("2026-12-23T10:20:00"), "Africa/Lagos", h)).toBe(20);
    expect(openMinutes(at("2026-12-26T17:50:00"), at("2026-12-28T09:10:00"), "Africa/Lagos", h)).toBe(20); // Saturday evening to Monday morning
  });
  const wrote = async (iso: string) => { await receiveInbound(ws, "whatsapp", `+${FROM}`, "Is the gown available?", { simulated: false, name: "Bola Ade", at: at(iso), externalId: randomUUID() }); return thread(); };
  it("alerts once for the assigned person, then the owner, then before the window closes, and starts again after a reply", async () => {
    const t = await wrote("2026-12-23T10:00:00"); await setThreadStatus(ws, t.id, "open", `user:${owner}`);
    for (const m of ["10", "16", "17", "31", "40"]) await waitingTick(at(`2026-12-23T10:${m}:00`));
    expect(await alerts("customer_waiting")).toMatchObject([{ message: expect.stringMatching(/Bola Ade has waited 16 minutes.*owner@/) }, { message: expect.stringMatching(/^Owner: Bola Ade is still waiting after 31/) }]);
    await waitingTick(at("2026-12-24T08:30:00")); expect(await alerts("customer_waiting")).toHaveLength(3);
    await q(`UPDATE inbox_threads SET waiting_since=NULL`); await wrote("2026-12-24T11:00:00"); await waitingTick(at("2026-12-24T11:20:00")); expect(await alerts("customer_waiting")).toHaveLength(4);
  });
  it("checks in once with a quiet new customer, only when switched on, open, and not stopped", async () => {
    const quiet = async () => { const t = await wrote("2026-12-23T14:00:00"); await q(`UPDATE inbox_threads SET status='pending', waiting_since=NULL`); await q(`INSERT INTO inbox_messages(thread_id, direction, body, author, simulated, at) VALUES ($1,'out','Yes it is','system',false,$2)`, [t.id, at("2026-12-23T14:05:00")]); };
    await quiet(); expect(await followUpTick(at("2026-12-24T10:00:00"))).toBe(0);
    await saveInboxSettings(ws, owner, { ...settings, followUpOn: true }); expect(await followUpTick(at("2026-12-24T08:30:00"))).toBe(0);
    await q(`UPDATE inbox_threads SET last_inbound_at=$1`, [new Date(Date.now() - 20 * 3600_000)]); // reply() checks the real clock
    const now = new Date(); await q(`UPDATE inbox_settings SET open_days='{1,2,3,4,5,6,7}', opens='00:00', closes='23:59:59'`);
    expect(await followUpTick(now)).toBe(1); expect(await followUpTick(now)).toBe(0); expect(await q(`SELECT 1 FROM outbound_messages`)).toHaveLength(1);
  });
  it("STOP needs no answer, and only team members can be assigned", async () => { await say("STOP"); const t = await thread(); expect(t.waiting_since).toBeNull(); await expect(setThreadStatus(ws, t.id, "open", `user:${randomUUID()}`)).rejects.toThrow(/Team member/); });
});
