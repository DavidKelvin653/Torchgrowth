import { beforeEach, describe, expect, it } from "vitest";
import { q, q1, tx } from "@/lib/db";
import { authorizeCampaign, bumpPolicy, markMissed, materializeOccurrences, pauseCampaign, prepareNextOccurrence, resumeCampaign } from "@/domain/campaigns";
import { publishPost } from "@/domain/publish";
import { installMock, postStatus, resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, conn: string, product: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  conn = await seedConnection(ws);
  product = await seedProduct(ws);
});

async function campaign(mode: "AUTO" | "MANUAL" = "AUTO", contentTypes = ["text"]) {
  const c = await q1<{ id: string }>(
    `INSERT INTO campaigns(workspace_id, connection_id, name, product_ids, weekdays, local_time, timezone, starts_on, approval_mode, content_types)
     VALUES ($1,$2,'Daily',$3,'{1,2,3,4,5,6,7}','09:00','Africa/Lagos',(now() AT TIME ZONE 'Africa/Lagos')::date,$4,$5) RETURNING id`,
    [ws, conn, [product], mode, contentTypes],
  );
  return c!.id;
}

describe("campaign authorization", () => {
  it("nothing is planned until the owner authorizes", async () => {
    await campaign();
    expect(await materializeOccurrences()).toBe(0);
  });
  it("refuses activation with an unconfirmed purchase URL (T25)", async () => {
    await q(`UPDATE products SET url_confirmed_at=NULL`);
    const id = await campaign();
    await expect(authorizeCampaign(ws, id, owner)).rejects.toMatchObject({ code: "URL_UNCONFIRMED" });
  });
});

describe("planner (T06, T11)", () => {
  it("materializes a 7-day horizon idempotently, even with concurrent planners", async () => {
    const id = await campaign();
    await authorizeCampaign(ws, id, owner);
    const counts = await Promise.all([materializeOccurrences(), materializeOccurrences(), materializeOccurrences()]);
    const rows = await q<{ scheduled_at: Date }>(`SELECT scheduled_at FROM occurrences ORDER BY scheduled_at`);
    expect(rows.length).toBeGreaterThanOrEqual(7);
    expect(rows.length).toBeLessThanOrEqual(8);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(rows.length);
    for (const r of rows) expect(r.scheduled_at.toISOString()).toMatch(/T08:00:00\.000Z$/);
  });
  it("concurrent preparation creates exactly one post per occurrence", async () => {
    const id = await campaign();
    await authorizeCampaign(ws, id, owner);
    await materializeOccurrences();
    await Promise.all(Array.from({ length: 6 }, () => prepareNextOccurrence()));
    const occ = await q<{ post_id: string | null; state: string }>(`SELECT post_id, state FROM occurrences WHERE post_id IS NOT NULL`);
    const posts = await q(`SELECT id FROM posts WHERE campaign_id=$1`, [id]);
    expect(posts.length).toBe(occ.length);
    expect(new Set(occ.map((o) => o.post_id)).size).toBe(occ.length);
    expect(occ.every((o) => o.state === "SCHEDULED")).toBe(true);
  });
  it("AUTO mode approves under the campaign policy; MANUAL waits for the owner", async () => {
    const id = await campaign("MANUAL");
    await authorizeCampaign(ws, id, owner);
    await materializeOccurrences();
    expect(await prepareNextOccurrence()).toBe("prepared");
    const p = await q1<{ id: string; status: string }>(`SELECT id, status FROM posts`);
    expect(p!.status).toBe("AWAITING_APPROVAL");
    const r = await q1<{ approved_at: Date | null; generator: { factsVersion: number } }>(`SELECT approved_at, generator FROM post_revisions`);
    expect(r!.approved_at).toBeNull();
    expect(r!.generator.factsVersion).toBe(1);
  });
  it("generates graphics when image content is allowed", async () => {
    const id = await campaign("AUTO", ["text", "image"]);
    await authorizeCampaign(ws, id, owner);
    await materializeOccurrences();
    await prepareNextOccurrence();
    const r = await q1<{ media_asset_id: string | null }>(`SELECT media_asset_id FROM post_revisions`);
    expect(r!.media_asset_id).toBeTruthy();
  });
  it("missed slots past the grace window are marked, never back-filled (T12)", async () => {
    const id = await campaign("MANUAL");
    await authorizeCampaign(ws, id, owner);
    await q(`INSERT INTO occurrences(campaign_id, workspace_id, intended_local_date, local_slot, scheduled_at, state) VALUES ($1,$2,'2026-01-01','09:00','2026-01-01T08:00:00Z','PLANNED'),($1,$2,'2026-01-02','09:00','2026-01-02T08:00:00Z','PLANNED')`, [id, ws]);
    expect(await markMissed()).toBe(2);
    expect(await prepareNextOccurrence(new Date("2026-01-01T07:00:00Z"))).toBe("none");
    expect(await q(`SELECT 1 FROM posts`)).toHaveLength(0);
  });
});

describe("policy changes and pause (T10, T25)", () => {
  it("changing a product's link blocks already-scheduled posts until re-approval", async () => {
    const mock = installMock();
    const id = await campaign();
    await authorizeCampaign(ws, id, owner);
    await materializeOccurrences();
    await prepareNextOccurrence();
    const p = (await q1<{ id: string; approved_revision_id: string }>(`SELECT id, approved_revision_id FROM posts`))!;
    await tx(async (c) => {
      await q(`UPDATE products SET purchase_url='https://example.com/new', url_confirmed_at=NULL, facts_version=facts_version+1 WHERE id=$1`, [product], c);
      await bumpPolicy(c, id, "test");
    });
    await q(`UPDATE posts SET scheduled_at=now() WHERE id=$1`, [p.id]);
    await publishPost({ postId: p.id, revisionId: p.approved_revision_id }, { mediaPollDelayMs: 1 });
    expect((await postStatus(p.id)).status_reason).toMatch(/CAMPAIGN_NEEDS_REAUTHORIZATION|REAUTHORIZATION/);
    expect(mock.calls.publish).toHaveLength(0);
  });
  it("paused campaigns do not send; resume re-schedules held posts within grace", async () => {
    const mock = installMock();
    const id = await campaign();
    await authorizeCampaign(ws, id, owner);
    await materializeOccurrences();
    await prepareNextOccurrence();
    const p = (await q1<{ id: string; approved_revision_id: string }>(`SELECT id, approved_revision_id FROM posts`))!;
    await q(`UPDATE posts SET scheduled_at=now() + interval '1 hour' WHERE id=$1`, [p.id]);
    await pauseCampaign(ws, id, owner);
    await publishPost({ postId: p.id, revisionId: p.approved_revision_id });
    expect((await postStatus(p.id)).status).toBe("BLOCKED");
    expect(mock.calls.publish).toHaveLength(0);
    await resumeCampaign(ws, id, owner);
    expect((await postStatus(p.id)).status).toBe("SCHEDULED");
  });
});
