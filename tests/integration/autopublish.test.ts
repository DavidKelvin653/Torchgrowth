import { beforeEach, describe, expect, it } from "vitest";
import { q, q1, tx } from "@/lib/db";
import { authorizeCampaign, bumpPolicy, materializeOccurrences, prepareNextOccurrence } from "@/domain/campaigns";
import { controlAuthorization, createAuthorization, expireAuthorizations, previewAuthorization } from "@/domain/autopublish";
import { publishPost } from "@/domain/publish";
import { ANGLES } from "@/content/types";
import { executeTool } from "@/agents/guardian";
import { TOOLS } from "@/agents/tools";
import "@/agents/tools-ops";
import { installMock, postStatus, resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, conn: string, product: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  conn = await seedConnection(ws);
  product = await seedProduct(ws);
});

async function campaign(over: { requires?: boolean; mode?: "AUTO" | "MANUAL" } = {}) {
  const c = await q1<{ id: string }>(
    `INSERT INTO campaigns(workspace_id, connection_id, name, product_ids, weekdays, local_time, timezone, starts_on, approval_mode, content_types, auto_requires_authorization, max_daily_posts)
     VALUES ($1,$2,'Daily',$3,'{1,2,3,4,5,6,7}','09:00','Africa/Lagos',(now() AT TIME ZONE 'Africa/Lagos')::date,$4,'{text}',$5,2) RETURNING id`,
    [ws, conn, [product], over.mode ?? "MANUAL", over.requires ?? true]);
  await authorizeCampaign(ws, c!.id, owner);
  return c!.id;
}
const grant = (id: string, over: Record<string, unknown> = {}) => createAuthorization(ws, owner, id, {
  connectionIds: [conn], angles: [...ANGLES], contentTypes: ["text"], maxDaily: 1, maxWeekly: 5, windowStart: "08:00", windowEnd: "20:00", days: 30,
  aiCostLimitUsd: null, safety: ["facts_only", "brand_rules", "confirmed_links", "licensed_media"], confirm: true, ...over });
const firstPost = async () => (await q1<{ id: string; status: string; status_reason: string | null; scheduled_at: Date; approved_revision_id: string | null }>(`SELECT id, status, status_reason, scheduled_at, approved_revision_id FROM posts ORDER BY created_at LIMIT 1`))!;

describe("authorization rules", () => {
  it("requires an active campaign, every safety requirement, sane limits, ready accounts and no TikTok", async () => {
    const id = await campaign();
    await expect(grant(id, { safety: ["facts_only"] })).rejects.toMatchObject({ code: "SAFETY_REQUIRED" });
    await expect(grant(id, { windowStart: "20:00", windowEnd: "08:00" })).rejects.toMatchObject({ code: "BAD_WINDOW" });
    await expect(grant(id, { maxDaily: 3 })).rejects.toMatchObject({ code: "BAD_VOLUME" }); // campaign allows 2
    await expect(grant(id, { confirm: false })).rejects.toThrow();
    const tt = await seedConnection(ws, { provider: "mock", sub: "tt" });
    await q(`UPDATE social_connections SET provider='tiktok' WHERE id=$1`, [tt]);
    await expect(grant(id, { connectionIds: [conn, tt] })).rejects.toMatchObject({ code: "INDIVIDUAL_CONSENT_REQUIRED" });
    const other = await seedConnection(ws, { provider: "mock", sub: "o" });
    await expect(grant(id, { connectionIds: [other] })).rejects.toMatchObject({ code: "ACCOUNT_NOT_INCLUDED" });
    const p = await previewAuthorization(ws, id, { connectionIds: [conn], angles: [...ANGLES], contentTypes: ["text"], maxDaily: 1, maxWeekly: 2, windowStart: "08:00", windowEnd: "20:00", days: 30, aiCostLimitUsd: null, safety: ["facts_only", "brand_rules", "confirmed_links", "licensed_media"] });
    expect(p.issues).toEqual([]);
    expect(p.slots.filter((s) => s.outcome === "auto").length).toBe(2); // weekly cap
    expect(p.slots.some((s) => s.reason === "Over the weekly limit")).toBe(true);
    const a = await grant(id, { aiCostLimitUsd: 5 });
    expect(await q1(`SELECT 1 FROM ai_limits WHERE scope='campaign' AND scope_key=$1 AND monthly_cost_usd=5`, [id])).toBeTruthy();
    // A second grant supersedes the first; only one can be open.
    await grant(id);
    expect((await q<{ status: string }>(`SELECT status FROM publishing_authorizations WHERE id=$1`, [a.id]))[0]!.status).toBe("superseded");
  });
});

describe("autonomous publishing", () => {
  it("publishes inside the authorization without individual approval, and asks the owner otherwise", async () => {
    const mock = installMock();
    const id = await campaign();
    // No authorization yet: new-model campaigns wait for approval even if set to AUTO.
    await q(`UPDATE campaigns SET approval_mode='AUTO' WHERE id=$1`, [id]);
    await materializeOccurrences();
    await prepareNextOccurrence();
    expect((await firstPost()).status).toBe("AWAITING_APPROVAL");
    await q(`DELETE FROM occurrences`); await q(`DELETE FROM posts`);

    const a = await grant(id);
    await materializeOccurrences();
    await prepareNextOccurrence();
    const p = await firstPost();
    expect(p.status).toBe("SCHEDULED");
    expect((await q1<{ approved_by: string }>(`SELECT approved_by FROM post_revisions WHERE id=$1`, [p.approved_revision_id]))!.approved_by).toBe(`authorization:${a.id}`);
    // Simulate the worker firing at the scheduled 09:00 Lagos slot, regardless of wall time.
    await publishPost({ postId: p.id, revisionId: p.approved_revision_id! }, { now: () => p.scheduled_at });
    expect(mock.calls.publish).toHaveLength(1);
    expect(["PROVIDER_ACCEPTED", "VERIFIED"]).toContain((await postStatus(p.id)).status);
  });

  it("outside the time window or a category goes to the owner with the reason", async () => {
    const id = await campaign();
    await grant(id, { windowStart: "12:00", windowEnd: "18:00" });
    await materializeOccurrences();
    await prepareNextOccurrence();
    const p = await firstPost();
    expect(p.status).toBe("AWAITING_APPROVAL");
    expect(p.status_reason).toMatch(/Outside the publishing window 12:00–18:00/);
  });

  it("revoking and pausing return unsent automatic posts to the approval queue; emergency stop also pauses the campaign", async () => {
    const id = await campaign();
    await grant(id);
    await materializeOccurrences();
    const res = await prepareNextOccurrence();
    if (res !== "prepared") throw new Error(JSON.stringify(await q(`SELECT state, reason FROM occurrences`)));
    expect((await q1<{ reason: string | null }>(`SELECT reason FROM occurrences ORDER BY scheduled_at LIMIT 1`))).toEqual({ reason: null });
    expect((await firstPost()).status).toBe("SCHEDULED");
    expect((await controlAuthorization(ws, owner, id, "pause")).returned).toBe(1);
    const p = await firstPost();
    expect(p.status).toBe("AWAITING_APPROVAL");
    expect(p.approved_revision_id).toBeNull();
    expect(await q1(`SELECT 1 FROM posts WHERE id=$1 AND auto_authorization_id IS NULL`, [p.id])).toBeTruthy();
    expect(await q1(`SELECT 1 FROM occurrences WHERE post_id=$1 AND state='AWAITING_APPROVAL'`, [p.id])).toBeTruthy();
    await controlAuthorization(ws, owner, id, "resume");
    await controlAuthorization(ws, owner, id, "emergency_stop");
    expect((await q1<{ status: string }>(`SELECT status FROM campaigns WHERE id=$1`, [id]))!.status).toBe("PAUSED");
    expect((await q1<{ status: string }>(`SELECT status FROM publishing_authorizations WHERE campaign_id=$1`, [id]))!.status).toBe("revoked");
    await expect(controlAuthorization(ws, owner, id, "resume")).rejects.toMatchObject({ code: "NO_AUTHORIZATION" });
    const audit = await q<{ action: string }>(`SELECT action FROM audit_events WHERE entity_id=$1 AND action LIKE 'autopublish.%' ORDER BY created_at`, [id]);
    expect(audit.map((x) => x.action)).toEqual(["autopublish.authorize", "autopublish.paused", "autopublish.active", "autopublish.revoked"]);
  });

  it("a material change (facts or campaign settings) blocks the send and needs renewal; expiry hands posts back", async () => {
    const mock = installMock();
    const id = await campaign();
    await grant(id);
    await materializeOccurrences();
    await prepareNextOccurrence();
    const p = await firstPost();
    await q(`UPDATE products SET facts_version=facts_version+1 WHERE id=$1`, [product]);
    await publishPost({ postId: p.id, revisionId: p.approved_revision_id! }, { now: () => p.scheduled_at });
    expect(mock.calls.publish).toHaveLength(0);
    expect((await postStatus(p.id)).status).toBe("BLOCKED");
    expect((await q1<{ status: string }>(`SELECT status FROM publishing_authorizations WHERE campaign_id=$1`, [id]))!.status).toBe("needs_renewal");

    // Campaign policy change also invalidates it.
    const id2 = await campaign();
    await grant(id2);
    await tx((c) => bumpPolicy(c, id2, "test"));
    await authorizeCampaign(ws, id2, owner);
    await q(`UPDATE campaigns SET status='PAUSED' WHERE id=$1`, [id]);
    await q(`DELETE FROM occurrences WHERE campaign_id=$1 AND post_id IS NULL`, [id]);
    await materializeOccurrences();
    expect(await prepareNextOccurrence()).toBe("prepared");
    expect((await q1<{ status: string }>(`SELECT status FROM publishing_authorizations WHERE campaign_id=$1`, [id2]))!.status).toBe("needs_renewal");

    // Expiry.
    const id3 = await campaign();
    await grant(id3, { days: 1 });
    expect(await expireAuthorizations(new Date(Date.now() + 2 * 86400_000))).toBe(1);
    expect((await q1<{ status: string }>(`SELECT status FROM publishing_authorizations WHERE campaign_id=$1`, [id3]))!.status).toBe("expired");
  });

  it("legacy AUTO campaigns (authorized before Phase I) keep their policy-level approval", async () => {
    const id = await campaign({ requires: false, mode: "AUTO" });
    await materializeOccurrences();
    await prepareNextOccurrence();
    const p = await firstPost();
    expect(p.status).toBe("SCHEDULED");
    expect((await q1<{ approved_by: string }>(`SELECT approved_by FROM post_revisions WHERE id=$1`, [p.approved_revision_id]))!.approved_by).toMatch(/^policy:/);
    expect(id).toBeTruthy();
  });

  it("agents can read and pause autonomy but never grant or resume it", async () => {
    const id = await campaign();
    await grant(id);
    expect(Object.keys(TOOLS).filter((t) => /authoriz|autopublish|autonom/.test(t)).sort()).toEqual(["autopublish_status", "pause_autonomous_publishing"]);
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "creative" };
    expect((await executeTool(ctx, "pause_autonomous_publishing", { campaignId: id, reason: "test" })).status).toBe("denied");
    const g = await executeTool({ ...ctx, agent: "guardian" }, "pause_autonomous_publishing", { campaignId: id, reason: "quota spike" });
    expect(["ok", "needs_approval"]).toContain(g.status);
    expect((await executeTool({ ...ctx, agent: "publisher" }, "autopublish_status", {})).status).toBe("ok");
  });
});
