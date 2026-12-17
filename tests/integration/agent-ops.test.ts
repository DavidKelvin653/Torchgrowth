import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1, tx } from "@/lib/db";
import { createProvider } from "@/ai/config";
import { setModelFactory } from "@/ai/providers";
import { decideApproval, executeTool } from "@/agents/guardian";
import { runAgent } from "@/agents/run";
import type { ToolCtx } from "@/agents/tools";
import { approvePost } from "@/domain/posts";
import { resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, conn: string, product: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  conn = await seedConnection(ws);
  product = await seedProduct(ws);
});
afterEach(() => setModelFactory(null));
const ctx = (agent: string): ToolCtx => ({ workspaceId: ws, tz: "Africa/Lagos", userId: owner, agent });
const okData = <T,>(r: Awaited<ReturnType<typeof executeTool>>) => {
  if (r.status !== "ok") throw new Error(`expected ok, got ${r.status}: ${"error" in r ? r.error : ""}`);
  return r.result.data as T;
};

describe("Phase C: agents perform real operations through the Guardian", () => {
  it("Creative generates a fact-checked draft with a rendered graphic; nothing is approved or scheduled", async () => {
    const d = okData<{ postId: string; mediaAssetId: string; url: string }>(await executeTool(ctx("creative"), "generate_post_draft", { productId: product, connectionId: conn }));
    const post = await q1<{ status: string; approved_revision_id: string | null; actor: string }>(
      `SELECT p.status, p.approved_revision_id, (SELECT actor FROM post_transitions WHERE post_id=p.id LIMIT 1) actor FROM posts p WHERE id=$1`, [d.postId]);
    expect(post).toEqual({ status: "DRAFT", approved_revision_id: null, actor: "agent:creative" });
    expect(await q1(`SELECT kind, validation_status FROM assets WHERE id=$1`, [d.mediaAssetId])).toEqual({ kind: "rendered_image", validation_status: "VALID" });
    expect(d.url).toBe(`/posts/${d.postId}`);
  });
  it("Creative writes its own caption: same validation as the app; invalid content is reported, not created", async () => {
    const ok = okData<{ postId: string }>(await executeTool(ctx("creative"), "create_post_draft", { connectionId: conn, caption: "Cash flow beats profit on paper. Here is how to read your bank balance weekly.", hashtags: ["Finance"], productId: product }));
    expect(await q1(`SELECT r.source, r.destination_url, r.generator->>'agent' agent FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.id=$1`, [ok.postId]))
      .toEqual({ source: "ai", destination_url: "https://example.com/money-mechanics", agent: "creative" });
    const bad = await executeTool(ctx("creative"), "create_post_draft", { connectionId: conn, caption: "x", platformOptions: { title: "not allowed here" } });
    expect(bad).toMatchObject({ status: "error", error: expect.stringMatching(/platform options/i) });
    const foreign = await seedConnection(await seedWorkspace(owner, "Other"));
    expect((await executeTool(ctx("creative"), "create_post_draft", { connectionId: foreign, caption: "Hello there" })).status).toBe("error");
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM posts`))!.n).toBe(1);
  });
  it("renders graphics and queues template videos as real assets", async () => {
    const g = okData<{ assetId: string }>(await executeTool(ctx("creative"), "render_graphic", { templateId: "educational-tip", headline: "Cash flow first", size: "portrait" }));
    expect(await q1(`SELECT width, height FROM assets WHERE id=$1`, [g.assetId])).toEqual({ width: 1080, height: 1350 });
    const v = okData<{ assetId: string; status: string }>(await executeTool(ctx("creative"), "render_video", { headline: "Cash flow first" }));
    expect(v.status).toBe("PROCESSING");
    expect(await q1(`SELECT task_identifier FROM graphile_worker.jobs WHERE key=$1`, [`render_video:${v.assetId}`])).toEqual({ task_identifier: "render_video" });
    expect(await q1(`SELECT actor FROM audit_events WHERE action='asset.render_video'`)).toEqual({ actor: "agent:creative" });
  });
  it("scheduling needs an owner-approved post AND an approval of the scheduling request", async () => {
    const { postId } = okData<{ postId: string }>(await executeTool(ctx("publisher"), "create_post_draft", { connectionId: conn, caption: "A weekly money routine in five minutes." }));
    const at = new Date(Date.now() + 86400_000).toISOString();
    const req1 = await executeTool(ctx("publisher"), "schedule_post", { postId, at });
    expect(req1).toMatchObject({ status: "needs_approval" });
    // Owner approves the scheduling request, but the post itself is not approved: honest refusal.
    expect(await decideApproval(ws, owner, (req1 as { approvalId: string }).approvalId, "approve", "Africa/Lagos")).toMatchObject({ status: "error", error: expect.stringMatching(/must approve this post/) });
    expect((await q1<{ status: string }>(`SELECT status FROM posts WHERE id=$1`, [postId]))!.status).toBe("DRAFT");
    await tx((c) => approvePost(c, ws, postId, `user:${owner}`));
    const req2 = await executeTool(ctx("publisher"), "schedule_post", { postId, at });
    expect(await decideApproval(ws, owner, (req2 as { approvalId: string }).approvalId, "approve", "Africa/Lagos")).toMatchObject({ status: "ok" });
    expect(await q1(`SELECT status FROM posts WHERE id=$1`, [postId])).toEqual({ status: "SCHEDULED" });
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM graphile_worker.jobs WHERE key=$1`, [`publish:${postId}`]))!.n).toBe(1);
    // Creative cannot schedule at all.
    expect(await executeTool(ctx("creative"), "schedule_post", { postId, at })).toMatchObject({ status: "denied" });
  });
  it("reports unavailable functionality honestly (no Google Ads connection)", async () => {
    const none = await executeTool(ctx("boost"), "google_ads_sync", {});
    expect(none).toMatchObject({ status: "ok", result: { summary: expect.stringMatching(/No budget plans/) } });
    await q(`INSERT INTO ad_budget_plans(workspace_id, name, platform, objective, currency, total_budget, starts_on, ends_on, google_ads_campaign_id) VALUES ($1,'Test',$2,$3,'USD',50,current_date,current_date + 7,'123')`, [ws, 'meta', 'clicks']);
    expect(await executeTool(ctx("boost"), "google_ads_sync", {})).toMatchObject({ status: "unavailable", error: expect.stringMatching(/No connected Google Ads account/) });
  });
  it("Guardian may pause a campaign (protective) but cannot resume or schedule", async () => {
    const camp = (await q1<{ id: string }>(`INSERT INTO campaigns(workspace_id, connection_id, name, status, weekdays, local_time, timezone, starts_on) VALUES ($1,$2,'Weekly tips','ACTIVE','{1}','09:00','Africa/Lagos',current_date) RETURNING id`, [ws, conn]))!;
    {
      expect((await executeTool(ctx("guardian"), "pause_campaign", { campaignId: camp.id, reason: "3 failed posts" })).status).toBe("ok");
      expect(await q1(`SELECT status FROM campaigns WHERE id=$1`, [camp.id])).toEqual({ status: "PAUSED" });
      expect(await q1(`SELECT actor FROM audit_events WHERE action='campaign.pause_by_agent'`)).toEqual({ actor: "agent:guardian" });
    }
    expect(await executeTool(ctx("guardian"), "schedule_post", { postId: product, at: new Date().toISOString() })).toMatchObject({ status: "denied" });
  });
  it("a model-driven Creative turn creates a real draft and reports its link (SIMULATED model)", async () => {
    await createProvider(ws, owner, { kind: "ollama", label: "Local", lightModel: "s", strongModel: "b", isPaid: false });
    let n = 0;
    setModelFactory((p, m) => new MockLanguageModelV4({ provider: p.kind, modelId: m, doGenerate: async () => {
      n++;
      const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
      return n === 1
        ? { content: [{ type: "tool-call", toolCallId: "c1", toolName: "create_post_draft", input: JSON.stringify({ connectionId: conn, caption: "Three signs your pricing is too low." }) }], finishReason: { unified: "tool-calls", raw: undefined }, usage, warnings: [] }
        : { content: [{ type: "text", text: "Draft ready for your approval." }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
    } }));
    const r = await runAgent({ workspaceId: ws, tz: "UTC", userId: owner }, { agent: "creative", messages: [{ role: "user", content: "Draft a post about pricing" }] });
    expect(r.toolEvents[0]).toMatchObject({ tool: "create_post_draft", outcome: { status: "ok" } });
    expect(await q1(`SELECT status FROM posts`)).toEqual({ status: "DRAFT" });
  });
});
