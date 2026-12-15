import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { q, q1 } from "@/lib/db";
import { publishPost } from "@/domain/publish";
import { deleteWorkspace } from "@/domain/workspaces";
import { rateLimit } from "@/lib/auth";
import { assetPath } from "@/media/storage";
import { installMock, resetDb, seedConnection, seedImageAsset, seedOwner, seedProduct, seedScheduledPost, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  other = await seedWorkspace(owner, "MoneyShift Africa");
});

describe("workspace deletion (privacy, spec §10)", () => {
  it("removes all workspace data and files but leaves other workspaces intact", async () => {
    installMock();
    const conn = await seedConnection(ws);
    const asset = await seedImageAsset(ws);
    await seedProduct(ws);
    const { postId, revisionId } = await seedScheduledPost(ws, conn, { mediaAssetId: asset });
    await publishPost({ postId, revisionId }, { mediaPollDelayMs: 1 });
    const keepConn = await seedConnection(other);
    await seedScheduledPost(other, keepConn, { caption: "Other workspace post" });
    const key = (await q1<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE id=$1`, [asset]))!.storage_key;
    expect(fs.existsSync(assetPath(key))).toBe(true);

    await expect(deleteWorkspace(owner, ws, "wrong name")).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    const r = await deleteWorkspace(owner, ws, "Money Mechanics");
    expect(r).toMatchObject({ posts: 1, publications: 1, files: 1, connections: 1 });
    for (const t of ["posts", "publications", "assets", "social_connections", "products", "notifications"])
      expect((await q(`SELECT 1 FROM ${t} WHERE workspace_id=$1`, [ws])).length, t).toBe(0);
    expect(fs.existsSync(assetPath(key))).toBe(false);
    expect((await q(`SELECT 1 FROM posts WHERE workspace_id=$1`, [other])).length).toBe(1);
    expect((await q1<{ action: string }>(`SELECT action FROM audit_events WHERE action='workspace.delete'`))!.action).toBe("workspace.delete");
  });
  it("refuses while a send is in flight", async () => {
    const conn = await seedConnection(ws);
    const { postId } = await seedScheduledPost(ws, conn);
    await q(`UPDATE posts SET status='SENDING' WHERE id=$1`, [postId]);
    await expect(deleteWorkspace(owner, ws, "Money Mechanics")).rejects.toMatchObject({ code: "IN_FLIGHT" });
  });
  it("cannot delete another user's workspace", async () => {
    const stranger = await seedOwner("stranger@example.test");
    await expect(deleteWorkspace(stranger, ws, "Money Mechanics")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("rate limiter", () => {
  it("allows up to the limit within the window", async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await rateLimit("t:key", 3, 60));
    expect(results).toEqual([true, true, true, false]);
  });
});
