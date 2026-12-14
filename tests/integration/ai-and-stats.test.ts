import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { q } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { generateDraft } from "@/domain/content";
import { operationalStats } from "@/lib/queries";
import { publishPost } from "@/domain/publish";
import { fakeLinkedIn, installMock, resetDb, seedConnection, seedOwner, seedProduct, seedScheduledPost, seedWorkspace } from "../helpers";

let owner: string, ws: string, product: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  product = await seedProduct(ws);
});
afterEach(() => {
  process.env.AI_PROVIDER = "none";
  process.env.AI_BASE_URL = "";
  process.env.AI_MODEL = "";
  resetEnvCache();
});

async function fakeAi(content: string) {
  const s = await fakeLinkedIn((_req, _b, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 321 } })));
  process.env.AI_PROVIDER = "openai-compatible";
  process.env.AI_BASE_URL = s.base + "/v1";
  process.env.AI_MODEL = "local-test-model";
  resetEnvCache();
  return s;
}

describe("content generation (T13, T23)", () => {
  it("works with no model configured, at no cost", async () => {
    const d = await generateDraft(ws, product, { angle: "product-benefit", withGraphic: false });
    expect(d.source).toBe("template");
    expect(d.destinationUrl).toBe("https://example.com/money-mechanics");
    expect(await q(`SELECT 1 FROM usage_ledger`)).toHaveLength(0);
  });
  it("uses valid AI output and records usage", async () => {
    const s = await fakeAi(JSON.stringify({ caption: "Cash flow is the oxygen of a small business. Money Mechanics explains it with worked examples.", hashtags: ["Finance"], headline: "Cash flow, explained", subheadline: "Worked examples", benefits: [], cta: "Learn more", templateId: "educational-tip" }));
    const d = await generateDraft(ws, product, { withGraphic: false });
    await s.close();
    expect(d.source).toBe("ai");
    expect((await q<{ units: string }>(`SELECT units FROM usage_ledger`))[0]!.units).toBe("321");
  });
  it("falls back to templates on malformed AI output", async () => {
    const s = await fakeAi("not json at all");
    const d = await generateDraft(ws, product, { withGraphic: false });
    await s.close();
    expect(d.source).toBe("template");
  });
  it("rejects AI output with invented claims, prices or URLs", async () => {
    for (const caption of ["Guaranteed to double your money!", "Only ₦5,000 today", "Buy at https://evil.example"]) {
      const s = await fakeAi(JSON.stringify({ caption, hashtags: [], headline: "H", templateId: "educational-tip" }));
      const d = await generateDraft(ws, product, { withGraphic: false });
      await s.close();
      expect(d.source).toBe("template");
    }
  });
});

describe("operational dashboard counts match the database (T24)", () => {
  it("counts drafts, scheduled, published and failures from real rows", async () => {
    installMock();
    const conn = await seedConnection(ws);
    const a = await seedScheduledPost(ws, conn);
    await seedScheduledPost(ws, conn, { at: new Date(Date.now() + 3600_000), caption: "Later post" });
    await publishPost(a);
    const s = await operationalStats(ws);
    expect(s).toMatchObject({ published: 1, publishedReal: 0, scheduled: 1, failed: 0 });
    const db = await q<{ n: number }>(`SELECT count(*)::int n FROM publications WHERE workspace_id=$1`, [ws]);
    expect(s.published).toBe(db[0]!.n);
  });
});

describe("near-duplicate avoidance", () => {
  it("moves to a different angle when the requested one would repeat a recent post", async () => {
    installMock();
    const conn = await seedConnection(ws);
    const first = await generateDraft(ws, product, { angle: "book-feature", withGraphic: false });
    await seedScheduledPost(ws, conn, { caption: first.caption, productId: product });
    const second = await generateDraft(ws, product, { angle: "book-feature", withGraphic: false, avoidSimilar: true });
    expect(second.angle).not.toBe("book-feature");
    expect(second.caption).not.toBe(first.caption);
  });
});
