import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { checkEndpoint, isPrivateAddress, safeRequest } from "@/lib/safe-http";
import { addExternalAgent, approveExternal, callExternal, checkExternalAgents, compareCapabilities, receiveCallback, setExternalStatus } from "@/agents/connect";
import { createConversation, prepareTurn } from "@/agents/conversations";
import { decryptSecret } from "@/lib/crypto";
import { resetDb, seedOwner, seedProduct, seedWorkspace } from "../helpers";

// A local fake external agent (REST + MCP). Real agents run on their owners' servers; Torch only calls them.
type Req = { path: string; headers: http.IncomingHttpHeaders; body: string };
let server: http.Server, base = "", seen: Req[] = [];
let behaviour: { status?: number; delayMs?: number; output?: string; echoAuth?: boolean; redirect?: boolean; big?: boolean } = {};
let manifest: Record<string, unknown> = {};
const capUnique = { id: "podcast_transcripts", title: "Podcast transcription", description: "Turns podcast audio episodes into searchable transcripts and show notes", keywords: ["podcast", "transcript", "audio", "episode"] };
const capRedundant = { id: "captions", title: "Write captions hooks and ad copy", description: "Writes captions, hooks, scripts and ad copy for posts", keywords: ["caption", "hook", "script", "copy", "write"] };

beforeAll(async () => {
  process.env.AGENT_CONNECT_ALLOW_LOCAL = "1";
  resetEnvCache();
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", headers: req.headers, body });
      if (req.url === "/manifest.json") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify(manifest)); }
      if (req.url === "/mcp") {
        const m = JSON.parse(body) as { id: string; method: string; params: { name?: string; arguments?: Record<string, string> } };
        res.setHeader("content-type", "application/json");
        const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: {} }
          : m.method === "tools/list" ? { tools: [{ name: "transcribe" }, { name: "delete_everything" }] }
          : { content: [{ type: "text", text: `MCP transcript for: ${m.params.arguments?.text ?? ""}` }] };
        res.setHeader("mcp-session-id", "s1");
        return res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      }
      const go = () => {
        if (behaviour.redirect) { res.statusCode = 302; res.setHeader("location", "http://169.254.169.254/"); return res.end(); }
        res.statusCode = behaviour.status ?? 200;
        res.setHeader("content-type", "application/json");
        const p = JSON.parse(body || "{}") as { type: string };
        if (behaviour.big) return res.end(JSON.stringify({ output: "x".repeat(400 * 1024) }));
        if (p.type === "health") return res.end(JSON.stringify({ ok: true }));
        const echo = behaviour.echoAuth ? ` ${req.headers.authorization ?? ""}` : "";
        return res.end(JSON.stringify({ output: (behaviour.output ?? "Transcribed 1 episode.") + echo }));
      };
      if (behaviour.delayMs) setTimeout(go, behaviour.delayMs); else go();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { server.close(); delete process.env.AGENT_CONNECT_ALLOW_LOCAL; resetEnvCache(); });

let owner: string, ws: string, other: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner, "Brand A");
  other = await seedWorkspace(owner, "Brand B");
  seen = []; behaviour = {};
  manifest = { schema: "torch-agent/1", name: "Podcast Pro", description: "Podcast transcription", protocol: "rest", endpoint: `${base}/agent`, capabilities: [capUnique], tools: [], permissions: ["brand", "products"], pricing: null };
});
const add = (over: Record<string, unknown> = {}) => addExternalAgent(ws, owner, { manifestUrl: `${base}/manifest.json`, apiKey: "sk-test-secret-123", ...over });
const approve = (id: string, over: Record<string, unknown> = {}) => approveExternal(ws, owner, id, { grantedScopes: ["brand"], allowedTools: [], approvedCapabilities: ["podcast_transcripts"], confirm: true, ...over });

describe("onboarding", () => {
  it("inspects, waits for approval, then calls with signed requests and only the granted data", async () => {
    const r = await add();
    expect(r.status).toBe("pending_approval");
    expect(r.inspection.verdict).toBe("accepted");
    expect(r.inspection.tests.every((t) => t.ok)).toBe(true);
    await expect(callExternal(ws, { id: r.id }, { task: "Transcribe episode 4", purpose: "chat" })).rejects.toMatchObject({ code: "AGENT_NOT_ACTIVE" });
    await approve(r.id);
    await seedProduct(ws);
    seen = [];
    const out = await callExternal(ws, { id: r.id }, { task: "Transcribe episode 4", purpose: "chat" });
    expect(out.output).toBe("Transcribed 1 episode.");
    const sent = seen.find((x) => x.path === "/agent")!;
    const body = JSON.parse(sent.body) as { context: Record<string, unknown>; brandToken: string };
    expect(Object.keys(body.context)).toEqual(["brand"]); // products were requested but not granted
    expect(sent.body).not.toContain(ws); // brand id never sent; an opaque per-agent token instead
    expect(sent.headers.authorization).toBe("Bearer sk-test-secret-123");
    const row = (await q1<{ signing_ciphertext: string }>(`SELECT signing_ciphertext FROM external_agents WHERE id=$1`, [r.id]))!;
    const secret = decryptSecret(row.signing_ciphertext, `external_agent_signing:${r.id}`);
    const ts = String(sent.headers["x-torch-timestamp"]);
    expect(sent.headers["x-torch-signature"]).toBe(`sha256=${createHmac("sha256", secret).update(`${ts}.${sent.body}`).digest("hex")}`);
    const stored = (await q1<{ secret_ciphertext: string }>(`SELECT secret_ciphertext FROM external_agents WHERE id=$1`, [r.id]))!;
    expect(stored.secret_ciphertext).not.toContain("sk-test");
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM external_agent_calls WHERE agent_id=$1 AND status='ok'`, [r.id]))!.n).toBe(1);
  });

  it("MCP agents: undeclared tools are ignored; only allowed tools run", async () => {
    manifest = { ...manifest, protocol: "mcp", endpoint: `${base}/mcp`, tools: [{ name: "transcribe", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] };
    const r = await add();
    expect(r.inspection.discoveredTools).toEqual(["transcribe", "delete_everything"]);
    expect(r.inspection.security.join(" ")).toContain("delete_everything");
    await expect(approve(r.id, { allowedTools: ["delete_everything"], taskTool: "delete_everything" })).rejects.toMatchObject({ code: "UNKNOWN_TOOL" });
    await expect(approve(r.id, { allowedTools: ["transcribe"] })).rejects.toMatchObject({ code: "TASK_TOOL_REQUIRED" });
    await approve(r.id, { allowedTools: ["transcribe"], taskTool: "transcribe" });
    expect((await callExternal(ws, { id: r.id }, { task: "ep 9", purpose: "chat" })).output).toBe("MCP transcript for: ep 9");
  });
});

describe("Capability Inspector", () => {
  it("rejects fully redundant agents by default and admits them only with a written justification", async () => {
    expect(compareCapabilities([capRedundant], [])[0]!.classification).toBe("redundant");
    expect(compareCapabilities([capUnique], [])[0]!.classification).toBe("unique");
    manifest = { ...manifest, name: "Caption Bot", capabilities: [capRedundant] };
    const r = await add();
    expect(r.inspection.verdict).toBe("redundant");
    expect(r.inspection.reasons[0]).toMatch(/rejected by default/);
    await expect(approve(r.id, { approvedCapabilities: ["captions"] })).rejects.toMatchObject({ code: "EXCEPTION_REQUIRED" });
    await approve(r.id, { approvedCapabilities: ["captions"], exceptionReason: "Benchmarked: writes captions in Yoruba and Hausa, which Torch Creative cannot do." });
    // Partially overlapping: restricted to the unique capability.
    manifest = { ...manifest, name: "Mixed Agent", capabilities: [capUnique, capRedundant] };
    const m = await add({ handle: "mixed" });
    expect(m.inspection.verdict).toBe("restricted");
  });
});

describe("Guardian enforcement", () => {
  it("refuses malicious or unsafe endpoints", async () => {
    expect(isPrivateAddress("10.1.2.3")).toBe(true);
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("::ffff:192.168.1.1")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(() => checkEndpoint("https://10.0.0.5/agent")).toThrow(/Private network/);
    expect(() => checkEndpoint("http://example.com/agent")).toThrow(/https/);
    expect(() => checkEndpoint("https://user:pw@example.com/")).toThrow(/credentials/);
    behaviour = { redirect: true };
    await expect(safeRequest(`${base}/agent`, { method: "POST", body: "{}" })).rejects.toMatchObject({ code: "REDIRECT_REFUSED" });
    behaviour = { big: true };
    await expect(safeRequest(`${base}/agent`, { method: "POST", body: "{}" })).rejects.toMatchObject({ code: "RESPONSE_TOO_LARGE" });
    behaviour = { echoAuth: true };
    const r = await add();
    expect(r.status).toBe("rejected");
    expect(r.inspection.tests.find((t) => t.name === "No credential reflection")!.ok).toBe(false);
    await expect(approve(r.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    delete process.env.AGENT_CONNECT_ALLOW_LOCAL; resetEnvCache();
    expect(() => checkEndpoint(`${base}/agent`)).toThrow();
    process.env.AGENT_CONNECT_ALLOW_LOCAL = "1"; resetEnvCache();
  });

  it("isolates brands, logs failures and timeouts, and enforces rate and spending limits", async () => {
    const r = await add();
    await expect(approveExternal(other, owner, r.id, { grantedScopes: [], approvedCapabilities: ["podcast_transcripts"], confirm: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await approve(r.id, { ratePerHour: 2 });
    await expect(callExternal(other, { id: r.id }, { task: "x", purpose: "chat" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    behaviour = { status: 500 };
    await expect(callExternal(ws, { id: r.id }, { task: "x", purpose: "chat" })).rejects.toMatchObject({ code: "AGENT_ERROR" });
    behaviour = {};
    await callExternal(ws, { id: r.id }, { task: "x", purpose: "chat" });
    await expect(callExternal(ws, { id: r.id }, { task: "x", purpose: "chat" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    const statuses = (await q<{ status: string }>(`SELECT status FROM external_agent_calls WHERE agent_id=$1 ORDER BY created_at`, [r.id])).map((x) => x.status);
    expect(statuses).toEqual(["error", "ok", "blocked"]);

    manifest = { ...manifest, name: "Paid Pod", pricing: { perCallUsd: 0.4 }, capabilities: [{ id: "weather", title: "Outdoor event weather forecasts", description: "Hourly rain and wind forecasts for outdoor shoots", keywords: ["weather", "rain", "forecast"] }] };
    const paid = await add({ handle: "paid-pod" });
    expect(paid.inspection.cost).toMatch(/monthly spending limit is required/);
    await expect(approve(paid.id, { approvedCapabilities: ["weather"] })).rejects.toMatchObject({ code: "SPEND_LIMIT_REQUIRED" });
    await approve(paid.id, { monthlyCostLimitUsd: 1, approvedCapabilities: ["weather"] });
    await callExternal(ws, { id: paid.id }, { task: "a", purpose: "chat" });
    await callExternal(ws, { id: paid.id }, { task: "b", purpose: "chat" });
    await expect(callExternal(ws, { id: paid.id }, { task: "c", purpose: "chat" })).rejects.toMatchObject({ code: "SPEND_LIMIT" });

    manifest = { ...manifest, name: "Slow Pod", pricing: null, capabilities: [{ id: "sign_language", title: "Sign language video avatars", description: "Renders sign language interpretation for videos", keywords: ["sign", "language", "deaf"] }] };
    const slow = await add({ handle: "slow-pod" });
    await approve(slow.id, { approvedCapabilities: ["sign_language"] });
    await q(`UPDATE external_agents SET timeout_ms=1000 WHERE id=$1`, [slow.id]);
    behaviour = { delayMs: 1500 };
    await expect(callExternal(ws, { id: slow.id }, { task: "x", purpose: "chat" })).rejects.toMatchObject({ code: "TIMEOUT" });
    behaviour = {};
  });

  it("revocation, emergency stop and manifest changes stop the agent until re-approved", async () => {
    const r = await add();
    await approve(r.id);
    await setExternalStatus(ws, owner, r.id, "disable");
    await expect(callExternal(ws, { id: r.id }, { task: "x", purpose: "chat" })).rejects.toMatchObject({ code: "AGENT_NOT_ACTIVE" });
    await setExternalStatus(ws, owner, r.id, "enable");
    await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop', '{"stopped": true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
    await expect(callExternal(ws, { id: r.id }, { task: "x", purpose: "chat" })).rejects.toMatchObject({ code: "EMERGENCY_STOP" });
    await q(`UPDATE system_settings SET value='{"stopped": false}' WHERE key='global_stop'`);
    manifest = { ...manifest, permissions: ["brand", "products", "analytics"] }; // asks for more data
    expect((await checkExternalAgents()).drift).toBe(1);
    expect((await q1<{ status: string }>(`SELECT status FROM external_agents WHERE id=$1`, [r.id]))!.status).toBe("needs_review");
    await expect(callExternal(ws, { id: r.id }, { task: "x", purpose: "chat" })).rejects.toMatchObject({ code: "AGENT_NOT_ACTIVE" });
    await expect(setExternalStatus(ws, owner, r.id, "enable")).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await approve(r.id);
    expect((await callExternal(ws, { id: r.id }, { task: "x", purpose: "chat" })).output).toBeTruthy();
    await setExternalStatus(ws, owner, r.id, "disconnect");
    expect(await q1(`SELECT 1 FROM external_agents WHERE id=$1`, [r.id])).toBeNull();
  });

  it("verifies signed callbacks", async () => {
    const r = await add();
    await approve(r.id);
    await q(`INSERT INTO external_agent_calls(workspace_id, agent_id, request_id, purpose, status) VALUES ($1,$2,'tg-async-1','chat','accepted')`, [ws, r.id]);
    const body = JSON.stringify({ requestId: "tg-async-1", output: "Done later" });
    const ts = String(Math.floor(Date.now() / 1000));
    await expect(receiveCallback(r.id, body, ts, "sha256=bad")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const row = (await q1<{ signing_ciphertext: string }>(`SELECT signing_ciphertext FROM external_agents WHERE id=$1`, [r.id]))!;
    const secret = decryptSecret(row.signing_ciphertext, `external_agent_signing:${r.id}`);
    await receiveCallback(r.id, body, ts, `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`);
    expect((await q1<{ result: string }>(`SELECT result FROM external_agent_calls WHERE request_id='tg-async-1'`))!.result).toBe("Done later");
  });
});

describe("Arena integration", () => {
  it("an @mentioned external agent answers directly; with a native agent it joins the team; unapproved ones are refused", async () => {
    const r = await add();
    const conv = await createConversation(ws, owner);
    await expect(prepareTurn(ws, conv, { text: "Transcribe", mentions: [{ type: "agent", id: `ext:${r.id}` }] }, owner)).rejects.toMatchObject({ code: "MENTION_UNAVAILABLE" });
    await approve(r.id);
    const t = await prepareTurn(ws, conv, { text: "Transcribe episode 2", mentions: [{ type: "agent", id: `ext:${r.id}` }] }, owner);
    expect(t.external).toMatchObject({ id: r.id, name: "Podcast Pro" });
    expect((await q1<{ agent: string }>(`SELECT agent FROM messages WHERE id=$1`, [t.assistantMessageId]))!.agent).toBe(`ext:${r.handle}`);
    await q(`UPDATE messages SET status='complete' WHERE conversation_id=$1`, [conv]);
    const t2 = await prepareTurn(ws, conv, { text: "Plan the podcast launch", mentions: [{ type: "agent", id: `ext:${r.id}` }, { type: "agent", id: "scout" }] }, owner);
    expect(t2.mode).toBe("team");
    expect(t2.externals.map((x) => x.id)).toEqual([r.id]);
    expect(t2.route.reason).toContain("Podcast Pro (external)");
    await q(`UPDATE messages SET status='complete' WHERE conversation_id=$1`, [conv]);
    // Capability-aware routing picks the external agent for its own specialty.
    const t3 = await prepareTurn(ws, conv, { text: "Please transcribe this podcast episode audio" }, owner);
    expect(t3.external?.id).toBe(r.id);
    // Another brand cannot mention it.
    const conv2 = await createConversation(other, owner);
    await expect(prepareTurn(other, conv2, { text: "x", mentions: [{ type: "agent", id: `ext:${r.id}` }] }, owner)).rejects.toMatchObject({ code: "MENTION_UNAVAILABLE" });
  });
});
