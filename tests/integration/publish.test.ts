import { beforeEach, describe, expect, it } from "vitest";
import { q, q1, tx } from "@/lib/db";
import { publishPost, reconcileStaleSending, resolveReconciliation, ownerVerifyPublication } from "@/domain/publish";
import { editPost } from "@/domain/posts";
import { ProviderError } from "@/providers/types";
import { installMock, jobsFor, takeJob, postStatus, resetDb, seedConnection, seedImageAsset, seedOwner, seedScheduledPost, seedWorkspace } from "../helpers";

// All provider calls here use the MOCK provider (labelled). No real LinkedIn request is made.
let owner: string, ws: string, conn: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  conn = await seedConnection(ws);
});

const fast = { mediaPollAttempts: 2, mediaPollDelayMs: 1 };

describe("happy path and evidence (T18)", () => {
  it("publishes once and records provider evidence before completing", async () => {
    const mock = installMock();
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    const r = await publishPost({ postId, revisionId }, fast);
    expect(r.outcome).toBe("accepted");
    expect(mock.calls.publish).toHaveLength(1);
    expect(mock.calls.publish[0]!.auth.authorUrn).toMatch(/^urn:li:person:/);
    expect((await postStatus(postId)).status).toBe("PROVIDER_ACCEPTED");
    const pub = await q1<{ evidence_level: string; provider_post_id: string; is_mock: boolean }>(`SELECT * FROM publications WHERE post_id=$1`, [postId]);
    expect(pub).toMatchObject({ evidence_level: "PROVIDER_ACCEPTED", is_mock: true });
    expect(pub!.provider_post_id).toMatch(/^urn:li:share:MOCK-/);
    await ownerVerifyPublication(ws, postId, owner);
    expect((await postStatus(postId)).status).toBe("VERIFIED");
  });
  it("uploads media and waits for readiness before creating the post (T17)", async () => {
    let n = 0;
    const mock = installMock({ mediaStatus: () => (++n < 2 ? { state: "PROCESSING" } : { state: "AVAILABLE" }) });
    const asset = await seedImageAsset(ws);
    const { postId, revisionId } = await seedScheduledPost(ws, conn, { mediaAssetId: asset });
    await publishPost({ postId, revisionId }, fast);
    expect(mock.calls.uploads).toBe(1);
    expect(mock.calls.publish[0]!.media?.mediaUrn).toMatch(/^urn:li:image:/);
  });
  it("never creates the post while media is still processing", async () => {
    const mock = installMock({ mediaStatus: () => ({ state: "PROCESSING" }) });
    const asset = await seedImageAsset(ws);
    const { postId, revisionId } = await seedScheduledPost(ws, conn, { mediaAssetId: asset });
    const r = await publishPost({ postId, revisionId }, fast);
    expect(r).toMatchObject({ outcome: "state", state: "RETRY_WAIT" });
    expect(mock.calls.publish).toHaveLength(0);
    expect(await jobsFor(postId)).toHaveLength(1);
  });
});

describe("duplicate prevention (T06)", () => {
  it("concurrent deliveries of the same job produce one external create", async () => {
    const mock = installMock({ publish: async () => { await new Promise((r) => setTimeout(r, 150)); return { providerPostId: "urn:li:share:1", httpStatus: 201 }; } });
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    const results = await Promise.all(Array.from({ length: 5 }, () => publishPost({ postId, revisionId }, fast)));
    expect(mock.calls.publish).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "accepted")).toHaveLength(1);
    expect((await q(`SELECT 1 FROM publications WHERE post_id=$1`, [postId])).length).toBe(1);
  });
  it("a repeated job after acceptance is a no-op", async () => {
    const mock = installMock();
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    await publishPost({ postId, revisionId }, fast);
    expect((await publishPost({ postId, revisionId }, fast)).outcome).toBe("skipped");
    expect(mock.calls.publish).toHaveLength(1);
  });
});

describe("ambiguous outcomes (T08)", () => {
  it("timeout after the request may have been sent → NEEDS_RECONCILIATION, no retry job", async () => {
    const mock = installMock({ publish: () => { throw new ProviderError("ambiguous", "socket timeout"); } });
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    await takeJob(postId);
    const r = await publishPost({ postId, revisionId }, fast);
    expect(r).toMatchObject({ state: "NEEDS_RECONCILIATION" });
    expect(await jobsFor(postId)).toHaveLength(0);
    expect((await publishPost({ postId, revisionId }, fast)).outcome).toBe("skipped");
    expect(mock.calls.publish).toHaveLength(1);
  });
  it("a crash mid-send is detected by lease expiry and never resent automatically", async () => {
    const mock = installMock();
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    await expect(publishPost({ postId, revisionId }, { ...fast, beforeSend: async () => { throw new Error("simulated crash"); } })).rejects.toThrow("simulated crash");
    expect((await postStatus(postId)).status).toBe("SENDING");
    await q(`UPDATE posts SET updated_at = now() - interval '10 minutes' WHERE id=$1`, [postId]);
    expect(await reconcileStaleSending(5)).toBe(1);
    expect((await postStatus(postId)).status).toBe("NEEDS_RECONCILIATION");
    expect(mock.calls.publish).toHaveLength(0);
  });
  it("owner resolution: found → OWNER_VERIFIED; not found requires duplicate-risk confirmation", async () => {
    installMock({ publish: () => { throw new ProviderError("ambiguous", "5xx"); } });
    const a = await seedScheduledPost(ws, conn);
    await publishPost(a, fast);
    await resolveReconciliation(ws, a.postId, owner, { found: true, permalink: "https://www.linkedin.com/feed/update/urn:li:share:9/" });
    expect((await postStatus(a.postId)).status).toBe("VERIFIED");
    const b = await seedScheduledPost(ws, conn, { caption: "Second post" });
    await publishPost(b, fast);
    await expect(resolveReconciliation(ws, b.postId, owner, { found: false, confirmDuplicateRisk: false })).rejects.toThrow(/duplicate/);
    await resolveReconciliation(ws, b.postId, owner, { found: false, confirmDuplicateRisk: true });
    expect((await postStatus(b.postId)).status).toBe("SCHEDULED");
    expect(await jobsFor(b.postId)).toHaveLength(1);
  });
});

describe("safe retries (T09)", () => {
  it("429 honours Retry-After with a bounded retry", async () => {
    installMock({ publish: () => { throw new ProviderError("rate_limited", "429", 429, 600); } });
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    const before = Date.now();
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status).toBe("RETRY_WAIT");
    const [job] = await jobsFor(postId);
    expect(job!.run_at.getTime()).toBeGreaterThanOrEqual(before + 600_000 - 1000);
    const attempt = await q1<{ state: string }>(`SELECT state FROM publish_attempts WHERE post_id=$1`, [postId]);
    expect(attempt!.state).toBe("RETRYABLE");
  });
  it("gives up after three safe retries", async () => {
    const mock = installMock({ publish: () => { throw new ProviderError("not_sent", "ECONNREFUSED"); } });
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    for (let i = 0; i < 4; i++) await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status).toBe("FAILED");
    expect(mock.calls.publish).toHaveLength(4);
  });
  it("validation rejection fails without retry", async () => {
    installMock({ publish: () => { throw new ProviderError("validation", "422 bad"); } });
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    await takeJob(postId);
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status).toBe("FAILED");
    expect(await jobsFor(postId)).toHaveLength(0);
  });
});

describe("authorization gates (T04, T05, T10, T12)", () => {
  it("expired token → REAUTH_REQUIRED and no send", async () => {
    const mock = installMock();
    const c2 = await seedConnection(ws, { expiresInSec: 30 });
    const { postId, revisionId } = await seedScheduledPost(ws, c2);
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status).toBe("REAUTH_REQUIRED");
    expect((await q1<{ status: string }>(`SELECT status FROM social_connections WHERE id=$1`, [c2]))!.status).toBe("REAUTH_REQUIRED");
    expect(mock.calls.publish).toHaveLength(0);
  });
  it("401 from provider marks the connection for reconnection", async () => {
    installMock({ publish: () => { throw new ProviderError("auth", "401", 401); } });
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status).toBe("REAUTH_REQUIRED");
    expect((await q1<{ status: string }>(`SELECT status FROM social_connections WHERE id=$1`, [conn]))!.status).toBe("REAUTH_REQUIRED");
  });
  it("missing w_member_social scope blocks the send", async () => {
    const mock = installMock();
    const c2 = await seedConnection(ws, { scopes: ["openid", "profile"] });
    const { postId, revisionId } = await seedScheduledPost(ws, c2);
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status_reason).toMatch(/MISSING_SCOPE/);
    expect(mock.calls.publish).toHaveLength(0);
  });
  it("unconfirmed account cannot publish", async () => {
    const mock = installMock();
    const c2 = await seedConnection(ws, { status: "PENDING_CONFIRMATION", confirmed: false });
    const { postId, revisionId } = await seedScheduledPost(ws, c2);
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status).toBe("BLOCKED");
    expect(mock.calls.publish).toHaveLength(0);
  });
  it("editing after approval invalidates approval; the stale job cannot send (T05)", async () => {
    const mock = installMock();
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    await tx((c) => editPost(c, ws, postId, { caption: "Edited text", hashtags: [], mediaAssetId: null, destinationUrl: null, source: "manual" }, owner));
    expect((await postStatus(postId)).status).toBe("DRAFT");
    expect((await publishPost({ postId, revisionId }, fast)).outcome).toBe("skipped");
    expect(mock.calls.publish).toHaveLength(0);
    await expect(q(`UPDATE post_revisions SET caption='x' WHERE id=$1`, [revisionId])).rejects.toThrow(/immutable/);
  });
  it("global emergency stop holds sends (T10)", async () => {
    const mock = installMock();
    await q(`UPDATE system_settings SET value='{"stopped":true}' WHERE key='global_stop'`);
    const { postId, revisionId } = await seedScheduledPost(ws, conn);
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status_reason).toMatch(/GLOBAL_STOP/);
    expect(mock.calls.publish).toHaveLength(0);
  });
  it("stop raised between claim checks still prevents the send (gate re-check before send)", async () => {
    const mock = installMock();
    const asset = await seedImageAsset(ws);
    const { postId, revisionId } = await seedScheduledPost(ws, conn, { mediaAssetId: asset });
    mock.behavior.mediaStatus = () => { void q(`UPDATE system_settings SET value='{"stopped":true}' WHERE key='global_stop'`); return { state: "AVAILABLE" }; };
    await publishPost({ postId, revisionId }, fast);
    await new Promise((r) => setTimeout(r, 50));
    expect(mock.calls.publish).toHaveLength(0);
    expect((await postStatus(postId)).status).toBe("BLOCKED");
  });
  it("overdue beyond the grace window is MISSED, not sent (T12)", async () => {
    const mock = installMock();
    const { postId, revisionId } = await seedScheduledPost(ws, conn, { at: new Date(Date.now() - 3 * 3600_000) });
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status).toBe("MISSED");
    expect(mock.calls.publish).toHaveLength(0);
  });
  it("account-wide daily safety cap", async () => {
    const mock = installMock();
    await q(`UPDATE workspaces SET daily_post_cap=1 WHERE id=$1`, [ws]);
    const a = await seedScheduledPost(ws, conn);
    const b = await seedScheduledPost(ws, conn, { caption: "Another" });
    await publishPost(a, fast);
    await publishPost(b, fast);
    expect(mock.calls.publish).toHaveLength(1);
    expect((await postStatus(b.postId)).status_reason).toMatch(/DAILY_SAFETY_CAP/);
  });
  it("live LinkedIn sends are held when ALLOW_LIVE_PUBLISH is false", async () => {
    const li = await seedConnection(ws, { provider: "linkedin" });
    const { postId, revisionId } = await seedScheduledPost(ws, li);
    await publishPost({ postId, revisionId }, fast);
    expect((await postStatus(postId)).status_reason).toMatch(/LIVE_PUBLISH_DISABLED/);
  });
});
