import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run, type Runner } from "graphile-worker";
import { pool, q } from "@/lib/db";
import { taskList } from "@/worker/tasks";
import { installMock, postStatus, resetDb, seedConnection, seedOwner, seedScheduledPost, seedWorkspace } from "../helpers";

// Runs the REAL Graphile Worker runner against the test database, with the MOCK provider.
let runner: Runner | null = null;
afterEach(async () => { await runner?.stop(); runner = null; });
beforeEach(async () => { await resetDb(); });

async function waitFor(fn: () => Promise<boolean>, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("timeout waiting for condition");
}

describe("durable worker execution (T07)", () => {
  it("a job scheduled while no worker runs is executed once a worker starts", async () => {
    const mock = installMock();
    const owner = await seedOwner();
    const ws = await seedWorkspace(owner);
    const conn = await seedConnection(ws);
    const { postId } = await seedScheduledPost(ws, conn, { at: new Date(Date.now() - 60_000) }); // overdue but within grace
    runner = await run({ pgPool: pool(), concurrency: 2, noHandleSignals: true, pollInterval: 200, taskList });
    await waitFor(async () => (await postStatus(postId)).status === "PROVIDER_ACCEPTED");
    expect(mock.calls.publish).toHaveLength(1);
    expect(await q(`SELECT 1 FROM graphile_worker.jobs`)).toHaveLength(0);
  });
  it("two workers do not double-publish", async () => {
    const mock = installMock({ publish: async () => { await new Promise((r) => setTimeout(r, 200)); return { providerPostId: "urn:li:share:" + Math.random().toString().slice(2), httpStatus: 201 }; } });
    const owner = await seedOwner();
    const ws = await seedWorkspace(owner);
    const conn = await seedConnection(ws);
    const ids = [];
    for (let i = 0; i < 2; i++) ids.push((await seedScheduledPost(ws, conn, { caption: `Post ${i}` })).postId);
    // duplicate enqueue of the same logical intent (simulates an at-least-once redelivery)
    await q(`SELECT graphile_worker.add_job('publish_post', json_build_object('postId', p.id, 'revisionId', p.approved_revision_id)) FROM posts p`);
    const r2 = await run({ pgPool: pool(), concurrency: 2, noHandleSignals: true, pollInterval: 200, taskList });
    runner = await run({ pgPool: pool(), concurrency: 2, noHandleSignals: true, pollInterval: 200, taskList });
    await waitFor(async () => (await q(`SELECT 1 FROM graphile_worker.jobs`)).length === 0);
    await r2.stop();
    expect(mock.calls.publish).toHaveLength(2);
    for (const id of ids) expect((await postStatus(id)).status).toBe("PROVIDER_ACCEPTED");
  });
});
