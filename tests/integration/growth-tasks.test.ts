import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { growthTasks } from "@/domain/growth-tasks";
import { resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
});

describe("growth tasks", () => {
  it("are checked against real records; mock connections and simulated publications never count", async () => {
    let g = await growthTasks(ws);
    expect(g.completed).toBe(0);
    expect(g.today.map((t) => t.id)).toEqual(["product", "account", "launch"]);
    expect(g.badges.every((b) => !b.earned)).toBe(true);

    await seedProduct(ws);
    const mock = await seedConnection(ws, { provider: "mock" });
    g = await growthTasks(ws);
    expect(g.tasks.find((t) => t.id === "product")!.done).toBe(true);
    expect(g.tasks.find((t) => t.id === "account")!.done).toBe(false);

    // Ten mock publications are not "10 posts".
    for (let k = 0; k < 10; k++) {
      const p = (await q1<{ id: string }>(`INSERT INTO posts(workspace_id, connection_id, status) VALUES ($1,$2,'VERIFIED') RETURNING id`, [ws, mock]))!.id;
      const r = (await q1<{ id: string }>(`INSERT INTO post_revisions(post_id, workspace_id, revision_no, caption, hashtags, author_connection_id, author_urn, content_hash, source) VALUES ($1,$2,1,'x','{}',$3,'u','h','manual') RETURNING id`, [p, ws, mock]))!.id;
      await q(`INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, accepted_at, evidence_level, is_mock) VALUES ($1,$2,$3,$4,'mock','u',$5, now(),'PROVIDER_ACCEPTED', true)`, [ws, p, mock, r, `m${k}`]);
    }
    g = await growthTasks(ws);
    expect(g.tasks.find((t) => t.id === "posts")).toMatchObject({ done: false, progress: { have: 0, need: 10 } });
    await seedConnection(ws, { provider: "linkedin" });
    g = await growthTasks(ws);
    expect(g.tasks.find((t) => t.id === "account")!.done).toBe(true);
    expect(g.xp).toBe(120);
    expect(g.stages.find((s) => s.id === "prelaunch")).toEqual({ id: "prelaunch", label: "Pre-launch", done: 2, total: 5 });
    // Another brand's progress is separate.
    const other = await seedWorkspace(owner, "Other");
    expect((await growthTasks(other)).completed).toBe(0);
  });
});
