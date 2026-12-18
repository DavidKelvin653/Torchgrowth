import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { createExperiment, evaluateExperiment, evaluateOpenExperiments, growthInsights, judge, listExperiments, normCdf, twoProportionP } from "@/domain/growth";
import { executeTool } from "@/agents/guardian";
import { recallMemory } from "@/agents/memory";
import { resetDb, seedConnection, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, conn: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  conn = await seedConnection(ws, { provider: "linkedin" });
});

let seq = 0;
async function post(o: { caption?: string; connectionId?: string; published?: { hoursAgo: number; mock?: boolean }; metrics?: { impressions: number; reactions: number; comments?: number } } = {}) {
  const c = o.connectionId ?? conn;
  const id = (await q1<{ id: string }>(`INSERT INTO posts(workspace_id, connection_id, status) VALUES ($1,$2,$3) RETURNING id`, [ws, c, o.published ? "VERIFIED" : "DRAFT"]))!.id;
  const rev = (await q1<{ id: string }>(`INSERT INTO post_revisions(post_id, workspace_id, revision_no, caption, hashtags, author_connection_id, author_urn, content_hash, source) VALUES ($1,$2,1,$3,'{}',$4,'urn:li:person:x','h','manual') RETURNING id`, [id, ws, o.caption ?? "Variant", c]))!.id;
  await q(`UPDATE posts SET latest_revision_id=$2 WHERE id=$1`, [id, rev]);
  if (o.published) {
    await q(`INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, accepted_at, evidence_level, is_mock)
             VALUES ($1,$2,$3,$4,'linkedin','urn:li:person:x',$5, now() - make_interval(hours => $6),'PROVIDER_ACCEPTED',$7)`, [ws, id, c, rev, `p${++seq}`, o.published.hoursAgo, o.published.mock ?? false]);
  }
  if (o.metrics) await q(`INSERT INTO post_metrics(workspace_id, post_id, source, bucket, impressions, reactions, comments, reshares) VALUES ($1,$2,'provider_api','72h',$3,$4,$5,0)`, [ws, id, o.metrics.impressions, o.metrics.reactions, o.metrics.comments ?? 0]);
  return id;
}
const base = { name: "Hook test", hypothesis: "A question hook earns more engagement", variable: "hook", metric: "engagement_rate" };

describe("statistics", () => {
  it("normal CDF and two-proportion z-test match known values", () => {
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normCdf(-1.96)).toBeCloseTo(0.025, 3);
    // 60/1000 vs 40/1000: z ≈ 2.03, p ≈ 0.042
    expect(twoProportionP(60, 1000, 40, 1000)!).toBeCloseTo(0.042, 2);
    expect(twoProportionP(0, 100, 0, 100)).toBeNull();
    expect(twoProportionP(5, 0, 1, 10)).toBeNull();
  });
  it("never declares a winner without significance; aggregate metrics are only directional", () => {
    const arm = (a: string, s: number, n: number) => ({ arm: a, posts: 1, published: 1, matured: 1, exposure: n, successes: s, value: s / n, sources: ["provider_api"] });
    expect(judge("engagement_rate", [arm("A", 52, 1000), arm("B", 50, 1000)], true, true)).toMatchObject({ winner: null, confidence: "insufficient" });
    expect(judge("engagement_rate", [arm("A", 120, 1000), arm("B", 50, 1000)], true, true)).toMatchObject({ winner: "A", confidence: "significant" });
    // Bonferroni: p≈0.042 passes alone, fails with three arms (alpha 0.025).
    expect(judge("engagement_rate", [arm("A", 60, 1000), arm("B", 40, 1000)], true, true).winner).toBe("A");
    expect(judge("engagement_rate", [arm("A", 60, 1000), arm("B", 40, 1000), arm("C", 40, 1000)], true, true).winner).toBeNull();
    expect(judge("views", [{ ...arm("A", 0, 1), value: 900 }, { ...arm("B", 0, 1), value: 500 }], true, true)).toMatchObject({ winner: "A", confidence: "directional", pValue: null });
    expect(judge("engagement_rate", [arm("A", 120, 1000), arm("B", 50, 1000)], false, true).confidence).toBe("insufficient");
  });
});

describe("experiments", () => {
  it("validates arms, platforms and duplicates", async () => {
    const a = await post(), b = await post();
    await expect(createExperiment(ws, "user:x", { ...base, posts: [{ postId: a, arm: "A" }, { postId: b, arm: "A" }] })).rejects.toMatchObject({ code: "ONE_ARM" });
    const yt = await seedConnection(ws, { provider: "youtube" });
    const c = await post({ connectionId: yt });
    await expect(createExperiment(ws, "user:x", { ...base, posts: [{ postId: a, arm: "A" }, { postId: c, arm: "B" }] })).rejects.toMatchObject({ code: "MIXED_PLATFORMS" });
    await createExperiment(ws, "user:x", { ...base, posts: [{ postId: a, arm: "A" }, { postId: b, arm: "B" }] });
    const d = await post();
    await expect(createExperiment(ws, "user:x", { ...base, posts: [{ postId: a, arm: "A" }, { postId: d, arm: "B" }] })).rejects.toMatchObject({ code: "POST_IN_EXPERIMENT" });
    const other = await seedWorkspace(owner, "Other");
    await expect(createExperiment(other, "user:x", { ...base, posts: [{ postId: d, arm: "A" }, { postId: b, arm: "B" }] })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("waits for maturity, ignores mock publications, then concludes with a significant winner and records the learning", async () => {
    const a = await post({ published: { hoursAgo: 100 }, metrics: { impressions: 2000, reactions: 200, comments: 40 } });
    const b = await post({ published: { hoursAgo: 10 }, metrics: { impressions: 2000, reactions: 80 } });
    const m = await post({ published: { hoursAgo: 100, mock: true }, metrics: { impressions: 100000, reactions: 1 } });
    const { id } = await createExperiment(ws, "user:x", { ...base, posts: [{ postId: a, arm: "A" }, { postId: b, arm: "B" }, { postId: m, arm: "B" }] });
    let r = await evaluateExperiment(ws, id);
    expect(r.status).toBe("running");
    expect(r.result!.confidence).toBe("insufficient");
    // Arm B matures; the mock publication never counts, so arm B can never be fully measured: remove it.
    await q(`DELETE FROM growth_experiment_posts WHERE post_id=$1`, [m]);
    r = await evaluateExperiment(ws, id, new Date(Date.now() + 80 * 3600_000));
    expect(r.status).toBe("concluded");
    expect(r.result).toMatchObject({ winner: "A", confidence: "significant" });
    expect(r.result!.arms.find((x) => x.arm === "B")!.exposure).toBe(2000);
    expect((await recallMemory(ws, "Hook test experiment")).some((x) => x.content.includes("Arm A won"))).toBe(true);
    expect(await q1(`SELECT 1 FROM audit_events WHERE workspace_id=$1 AND action='experiment.concluded'`, [ws])).toBeTruthy();
  });

  it("is inconclusive when matured arms do not differ, and times out after 30 days without data", async () => {
    const a = await post({ published: { hoursAgo: 100 }, metrics: { impressions: 1000, reactions: 50 } });
    const b = await post({ published: { hoursAgo: 100 }, metrics: { impressions: 1000, reactions: 52 } });
    const { id } = await createExperiment(ws, "user:x", { ...base, posts: [{ postId: a, arm: "A" }, { postId: b, arm: "B" }] });
    expect((await evaluateExperiment(ws, id)).status).toBe("inconclusive");

    const c = await post({ published: { hoursAgo: 100 } }); // never measured
    const d = await post({ published: { hoursAgo: 100 }, metrics: { impressions: 1000, reactions: 10 } });
    const e2 = await createExperiment(ws, "user:x", { ...base, name: "Timing", variable: "posting_time", posts: [{ postId: c, arm: "A" }, { postId: d, arm: "B" }] });
    expect((await evaluateOpenExperiments()).evaluated).toBe(1);
    expect((await evaluateExperiment(ws, e2.id)).status).toBe("running");
    const later = await evaluateExperiment(ws, e2.id, new Date(Date.now() + 31 * 86400_000));
    expect(later.status).toBe("inconclusive");
    expect(later.result!.verdict).toMatch(/Stopped after 30 days/);
    expect((await listExperiments(ws)).map((x) => x.status).sort()).toEqual(["inconclusive", "inconclusive"]);
  });

  it("agents: Creative can set up an experiment from drafts; Scout can read but not create; nothing is approved or scheduled", async () => {
    const a = await post(), b = await post();
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "creative" };
    const r = await executeTool(ctx, "create_experiment", { name: "CTA test", hypothesis: "A direct CTA earns more clicks", variable: "cta", metric: "click_rate", posts: [{ postId: a, arm: "A" }, { postId: b, arm: "B" }] });
    expect(r.status).toBe("ok");
    expect((await q<{ status: string }>(`SELECT status FROM posts WHERE id = ANY($1::uuid[])`, [[a, b]])).map((x) => x.status)).toEqual(["DRAFT", "DRAFT"]);
    expect((await executeTool({ ...ctx, agent: "scout" }, "list_experiments", {})).status).toBe("ok");
    expect((await executeTool({ ...ctx, agent: "scout" }, "create_experiment", { name: "x1", hypothesis: "hypothesis", variable: "cta", posts: [{ postId: a, arm: "A" }, { postId: b, arm: "B" }] })).status).toBe("denied");
  });
});

describe("growth insights", () => {
  it("reports timing and caption buckets with sample sizes from real posts only", async () => {
    for (let k = 0; k < 4; k++) await post({ caption: "Why does cash flow matter?\nMore", published: { hoursAgo: 30 + k * 24 }, metrics: { impressions: 1000, reactions: 80 } });
    await post({ caption: "Short statement", published: { hoursAgo: 40 }, metrics: { impressions: 1000, reactions: 10 } });
    await post({ caption: "Mock", published: { hoursAgo: 40, mock: true }, metrics: { impressions: 1000, reactions: 999 } });
    const g = await growthInsights(ws, "UTC");
    expect(g.posts).toBe(5);
    const li = g.platforms[0]!;
    expect(li.platform).toBe("linkedin");
    expect(li.timing.byDaypart.reduce((n, b) => n + b.n, 0)).toBe(5);
    const q1b = li.captions.question.find((b) => b.label === "Opens with a question")!;
    expect(q1b).toMatchObject({ n: 4, medianEngagementRate: 0.08 });
    expect(li.retention).toBeNull();
  });
});
