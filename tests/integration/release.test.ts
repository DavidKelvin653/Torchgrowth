import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { authorizeCampaign, materializeOccurrences, prepareNextOccurrence } from "@/domain/campaigns";
import { controlAuthorization, createAuthorization } from "@/domain/autopublish";
import { publishPost } from "@/domain/publish";
import { createLaunch, getLaunch, launchReport } from "@/domain/launches";
import { getProject, saveProject } from "@/domain/commercial";
import { cancelExperiment, createExperiment } from "@/domain/growth";
import { addCost, campaignIntelligence, deleteCost } from "@/domain/attribution";
import { ANGLES } from "@/content/types";
import { GET as assetlinks } from "@/app/.well-known/assetlinks.json/route";
import { installMock, postStatus, resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

// MVP 4 Phase J: cross-cutting release checks on top of the per-phase suites.
let owner: string, a: string, b: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  a = await seedWorkspace(owner, "Brand A");
  b = await seedWorkspace(owner, "Brand B");
});

async function activeCampaign(ws: string, conn: string, product: string, maxDaily = 2) {
  const c = await q1<{ id: string }>(
    `INSERT INTO campaigns(workspace_id, connection_id, name, product_ids, weekdays, local_time, timezone, starts_on, content_types, auto_requires_authorization, max_daily_posts)
     VALUES ($1,$2,'Daily',$3,'{1,2,3,4,5,6,7}','09:00','Africa/Lagos',(now() AT TIME ZONE 'Africa/Lagos')::date,'{text}',true,$4) RETURNING id`, [ws, conn, [product], maxDaily]);
  await authorizeCampaign(ws, c!.id, owner);
  return c!.id;
}
const grant = (ws: string, id: string, conn: string, over: Record<string, unknown> = {}) => createAuthorization(ws, owner, id, {
  connectionIds: [conn], angles: [...ANGLES], contentTypes: ["text"], maxDaily: 1, maxWeekly: 7, windowStart: "00:00", windowEnd: "23:59", days: 30,
  aiCostLimitUsd: null, safety: ["facts_only", "brand_rules", "confirmed_links", "licensed_media"], confirm: true, ...over });

describe("cross-brand isolation of MVP 4 features", () => {
  it("launches, commercials, experiments, costs and autonomy cannot be reached from another brand", async () => {
    const pa = await seedProduct(a);
    const launch = await createLaunch(a, "user:x", { productId: pa, name: "L", slug: "brand-a-launch", launchAt: new Date(Date.now() + 9 * 864e5).toISOString() });
    await expect(getLaunch(b, launch.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(launchReport(b, launch.id, "UTC")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createLaunch(b, "user:x", { productId: pa, name: "L", slug: "brand-b-launch", launchAt: new Date(Date.now() + 9 * 864e5).toISOString() })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const proj = await saveProject(a, "user:x", { name: "Ad", timeline: { preset: "square", scenes: [{ id: "s0", durationMs: 1200, background: { type: "color", color: "#000000" }, layers: [], transition: "cut" }] } });
    await expect(getProject(b, proj.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    const ca = await seedConnection(a, { provider: "linkedin" });
    const posts = [];
    for (let k = 0; k < 2; k++) posts.push((await q1<{ id: string }>(`INSERT INTO posts(workspace_id, connection_id, status) VALUES ($1,$2,'DRAFT') RETURNING id`, [a, ca]))!.id);
    await expect(createExperiment(b, "user:x", { name: "Hook test", hypothesis: "hypothesis", variable: "hook", posts: [{ postId: posts[0], arm: "A" }, { postId: posts[1], arm: "B" }] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const exp = await createExperiment(a, "user:x", { name: "Hook test", hypothesis: "hypothesis", variable: "hook", posts: [{ postId: posts[0], arm: "A" }, { postId: posts[1], arm: "B" }] });
    await expect(cancelExperiment(b, "user:x", exp.id)).rejects.toMatchObject({ code: "NOT_OPEN" });

    const camp = await activeCampaign(a, await seedConnection(a), pa);
    await expect(addCost(b, "user:x", { campaignId: camp, kind: "ad_spend", amount: 5, currency: "USD", incurredOn: "2026-12-01" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const cost = await addCost(a, "user:x", { campaignId: camp, kind: "ad_spend", amount: 5, currency: "USD", incurredOn: new Date().toISOString().slice(0, 10) });
    await expect(deleteCost(b, "user:x", cost.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await campaignIntelligence(b)).groups.some((g) => g.id === camp)).toBe(false);

    await expect(createAuthorization(b, owner, camp, {})).rejects.toThrow();
    await expect(controlAuthorization(b, owner, camp, "revoke")).rejects.toMatchObject({ code: "NO_AUTHORIZATION" });
  });
});

describe("emergency stop and concurrency", () => {
  it("the global emergency stop holds autonomously approved posts at send time", async () => {
    const mock = installMock();
    const conn = await seedConnection(a);
    const camp = await activeCampaign(a, conn, await seedProduct(a));
    await grant(a, camp, conn);
    await materializeOccurrences();
    await prepareNextOccurrence();
    const p = (await q1<{ id: string; approved_revision_id: string; auto_authorization_id: string | null }>(`SELECT id, approved_revision_id, auto_authorization_id FROM posts`))!;
    expect(p.auto_authorization_id).toBeTruthy();
    await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop', '{"stopped": true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
    await q(`UPDATE posts SET scheduled_at=now() WHERE id=$1`, [p.id]);
    await publishPost({ postId: p.id, revisionId: p.approved_revision_id });
    expect(mock.calls.publish).toHaveLength(0);
    expect((await postStatus(p.id)).status_reason).toMatch(/GLOBAL_STOP/);
    await q(`UPDATE system_settings SET value='{"stopped": false}' WHERE key='global_stop'`);
  });

  it("parallel preparation never exceeds the autonomous daily limit", async () => {
    const conn = await seedConnection(a);
    const camp = await activeCampaign(a, conn, await seedProduct(a), 3);
    await grant(a, camp, conn, { maxDaily: 1 });
    // Three slots on the same local day (tomorrow), prepared concurrently by three planners. All within the 36 hours prepared ahead, at any time of day.
    const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    for (const hh of ["06", "08", "10"])
      await q(`INSERT INTO occurrences(campaign_id, workspace_id, intended_local_date, local_slot, scheduled_at, state) VALUES ($1,$2,$3,$4,$5,'PLANNED')`, [camp, a, day, `${hh}:00`, `${day}T${hh}:00:00+01:00`]);
    const results = await Promise.all([prepareNextOccurrence(), prepareNextOccurrence(), prepareNextOccurrence()]);
    expect(results.filter((r) => r === "prepared").length).toBeGreaterThanOrEqual(1);
    while ((await prepareNextOccurrence()) === "prepared") { /* drain */ }
    const auto = await q1<{ n: number }>(`SELECT count(*)::int n FROM posts WHERE campaign_id=$1 AND auto_authorization_id IS NOT NULL`, [camp]);
    const waiting = await q1<{ n: number }>(`SELECT count(*)::int n FROM posts WHERE campaign_id=$1 AND status='AWAITING_APPROVAL'`, [camp]);
    expect(auto!.n).toBe(1);
    expect(waiting!.n).toBe(2);
  });
});

describe("Android app verification file", () => {
  it("is published only when the package and certificate fingerprint are configured", async () => {
    expect(assetlinks().status).toBe(404);
    process.env.ANDROID_TWA_PACKAGE = "com.torchgrowth.app";
    process.env.ANDROID_TWA_CERT_SHA256 = Array.from({ length: 32 }, () => "AB").join(":");
    resetEnvCache();
    const r = assetlinks();
    expect(r.status).toBe(200);
    expect((await r.json())[0]).toMatchObject({ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: "com.torchgrowth.app" } });
    delete process.env.ANDROID_TWA_PACKAGE; delete process.env.ANDROID_TWA_CERT_SHA256;
    resetEnvCache();
  });
});
