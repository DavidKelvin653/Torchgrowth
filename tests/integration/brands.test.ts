import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { deleteAudience, listAudiences, portfolio, saveAudience } from "@/domain/brands";
import { buildAgentContext } from "@/agents/context";
import { executeTool } from "@/agents/guardian";
import { remember, recallMemory } from "@/agents/memory";
import { resetDb, seedConnection, seedOwner, seedWorkspace } from "../helpers";

let owner: string, other: string, a: string, b: string, foreign: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  other = await seedOwner("someone-else@example.test");
  a = await seedWorkspace(owner, "Money Mechanics");
  b = await seedWorkspace(owner, "Side Brand");
  foreign = await seedWorkspace(other, "Not Yours");
});

describe("brand audiences", () => {
  it("are brand-scoped, validated, and one primary per brand", async () => {
    const x = await saveAudience(a, owner, { name: "Lagos SMEs", description: "Owners of small shops", ageRange: "25-44", locations: ["Lagos"], platforms: ["instagram"], isPrimary: true });
    await saveAudience(a, owner, { name: "Students", isPrimary: true });
    expect((await listAudiences(a)).map((r) => [r.name, r.is_primary])).toEqual([["Students", true], ["Lagos SMEs", false]]);
    await expect(saveAudience(a, owner, { name: "Bad", ageRange: "young" })).rejects.toThrow();
    await expect(saveAudience(b, owner, { name: "Hijack" }, x.id)).rejects.toMatchObject({ status: 404 });
    await expect(deleteAudience(foreign, other, x.id)).rejects.toMatchObject({ status: 404 });
    expect(await listAudiences(b)).toEqual([]);
  });
  it("reach agents as brand context, together with visual guidelines, for that brand only", async () => {
    await q(`UPDATE workspaces SET brand_settings = brand_settings || '{"tone":"Practical, no hype","visualDos":["Real product photos"],"accentColor":"#FF6A27"}'::jsonb WHERE id=$1`, [a]);
    await saveAudience(a, owner, { name: "Lagos SMEs", description: "Owners of small shops", interests: ["pricing"], isPrimary: true });
    const ctxA = (await buildAgentContext(a, "plan content")).context;
    expect(ctxA).toContain('Target audience (primary) "Lagos SMEs": Owners of small shops');
    expect(ctxA).toContain("Brand tone: Practical, no hype.");
    expect(ctxA).toContain("Visual guidelines: do Real product photos");
    expect((await buildAgentContext(b, "plan content")).context).not.toContain("Lagos SMEs");
  });
});

describe("portfolio and isolation", () => {
  it("covers only brands the user is a member of, with real stored numbers", async () => {
    const conn = await seedConnection(a);
    const post = (await q1<{ id: string }>(`INSERT INTO posts(workspace_id, connection_id, status) VALUES ($1,$2,'VERIFIED') RETURNING id`, [a, conn]))!.id;
    const rev = (await q1<{ id: string }>(`INSERT INTO post_revisions(post_id, workspace_id, revision_no, caption, hashtags, author_connection_id, author_urn, content_hash, source) VALUES ($1,$2,1,'x','{}',$3,'urn:li:person:x','h','manual') RETURNING id`, [post, a, conn]))!.id;
    await q(`INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, accepted_at, evidence_level, is_mock) VALUES ($1,$2,$3,$4,'linkedin','urn:li:person:x','p1', now() - interval '2 days','PROVIDER_ACCEPTED', false)`, [a, post, conn, rev]);
    await q(`INSERT INTO post_metrics(workspace_id, post_id, source, bucket, impressions, reactions, comments, reshares) VALUES ($1,$2,'provider_api','24h',1000,40,8,2)`, [a, post]);
    await q(`INSERT INTO conversions(workspace_id, occurred_at, revenue, currency, source) VALUES ($1, now() - interval '1 day', 30, 'USD', 'owner_entered')`, [a]);
    const p = await portfolio(owner);
    expect(p.brands.map((x) => x.name)).toEqual(["Money Mechanics", "Side Brand"]);
    expect(p.brands[0]).toMatchObject({ published30d: 1, engagements30d: 50, exposure30d: 1000, engagementRate: 0.05, conversions30d: 1, revenue30d: 30 });
    expect(p.totals).toMatchObject({ published30d: 1, conversions30d: 1, revenue30d: 30, engagementRate: 0.05 });
    expect((await portfolio(other)).brands.map((x) => x.name)).toEqual(["Not Yours"]);
  });
  it("only Commander gets the aggregated portfolio tool; memories never cross brands", async () => {
    const r = await executeTool({ workspaceId: a, tz: "UTC", userId: owner, agent: "commander" }, "portfolio_overview", {});
    expect(r.status).toBe("ok");
    expect(JSON.stringify(r)).not.toContain("Not Yours");
    expect((await executeTool({ workspaceId: a, tz: "UTC", userId: owner, agent: "scout" }, "portfolio_overview", {})).status).toBe("denied");
    await remember(a, { kind: "business", content: "Money Mechanics sells a book about cash flow", source: "owner" });
    expect(await recallMemory(b, "book cash flow")).toEqual([]);
  });
});
