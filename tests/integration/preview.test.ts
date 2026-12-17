import { beforeEach, describe, expect, it } from "vitest";
import { q } from "@/lib/db";
import { previewLinkedInRequest } from "@/domain/preview";
import { resetDb, seedConnection, seedImageAsset, seedOwner, seedScheduledPost, seedWorkspace } from "../helpers";

let ws: string;
beforeEach(async () => {
  await resetDb();
  ws = await seedWorkspace(await seedOwner());
});

describe("dry-run request preview", () => {
  it("shows the exact escaped commentary and media steps, masks the author and never includes the token", async () => {
    const conn = await seedConnection(ws, { provider: "linkedin" });
    const asset = await seedImageAsset(ws);
    const { postId } = await seedScheduledPost(ws, conn, { caption: "Cash (flow) matters #1", mediaAssetId: asset });
    const p = await previewLinkedInRequest(ws, postId);
    expect(p.body.commentary).toBe("Cash \\(flow\\) matters \\#1\n\n{hashtag|\\#|Finance}");
    expect(p.body.author).toMatch(/^urn:li:person:.{2}••••.{2}$/);
    expect((p.body.content as { media: { id: string } }).media.id).toBe("<image URN assigned by LinkedIn after upload>");
    expect(p.steps[0]).toMatch(/rest\/images\?action=initializeUpload/);
    expect(JSON.stringify(p)).not.toMatch(/fake-access-token/);
    expect(p.isMock).toBe(false);
    const live = p.checks.find((c) => c.label.includes("ALLOW_LIVE_PUBLISH"));
    expect(live?.ok).toBe(false);
    expect(p.ready).toBe(false);
  });
  it("reports an unapproved revision", async () => {
    const conn = await seedConnection(ws);
    const { postId } = await seedScheduledPost(ws, conn);
    await q(`UPDATE posts SET approved_revision_id=NULL WHERE id=$1`, [postId]);
    const p = await previewLinkedInRequest(ws, postId);
    expect(p.checks.find((c) => c.label === "Latest revision approved")!.ok).toBe(false);
  });
});
