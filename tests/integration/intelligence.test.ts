import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { computePlan } from "@/domain/budget";
import { syncGoogleAds } from "@/domain/ads-sync";
import { growthIntelligence, prepareVariations, youtubeAudience } from "@/domain/intelligence";
import { createTrackedLink, recordConversion } from "@/domain/conversions";
import { fakeLinkedIn as fakeServer, resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, servers: { close: () => Promise<void> }[] = [];
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  Object.assign(process.env, { GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token-test", GOOGLE_ADS_LOGIN_CUSTOMER_ID: "" });
  resetEnvCache();
});
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
  for (const k of ["GOOGLE_ADS_BASE_OVERRIDE", "YOUTUBE_ANALYTICS_BASE_OVERRIDE"]) delete process.env[k];
  resetEnvCache();
});
async function simulate(h: Parameters<typeof fakeServer>[0], name: string) {
  const s = await fakeServer(h);
  servers.push(s);
  process.env[name] = s.base;
  resetEnvCache();
}

describe("ROAS", () => {
  it("is computed only from recorded revenue", () => {
    const base = { total_budget: 10000, starts_on: "2026-12-01", ends_on: "2026-12-31", objective: "conversions" as const, benchmark_cpc: null, benchmark_cpm: null, benchmark_cvr: null, product_price: null, gross_margin_pct: null };
    expect(computePlan(base, [{ spend: 2000, impressions: null, clicks: 10, conversions: 1 }], "2026-12-05").roas).toBeNull();
    const c = computePlan(base, [{ spend: 2000, impressions: null, clicks: 10, conversions: 1, revenue: 5000 }], "2026-12-05");
    expect(c.roas).toBe(2.5);
    expect(c.advice.join(" ")).toMatch(/Return on ad spend 2\.50/);
  });
});

describe("Google Ads read-only sync (SIMULATED API)", () => {
  it("upserts daily rows for the linked campaign and never calls mutate", async () => {
    const conn = await seedConnection(ws, { provider: "google_ads", scopes: ["https://www.googleapis.com/auth/adwords"], sub: "1234567890" });
    await q(`UPDATE social_connections SET author_urn='google_ads:customer:1234567890' WHERE id=$1`, [conn]);
    const plan = await q1<{ id: string }>(`INSERT INTO ad_budget_plans(workspace_id, name, platform, objective, currency, total_budget, starts_on, ends_on, google_ads_campaign_id) VALUES ($1,'GA','Google Ads','conversions','NGN',50000,current_date - 2,current_date + 20,'987654') RETURNING id`, [ws]);
    const paths: string[] = [];
    await simulate((req, b, res) => {
      paths.push(req.url!);
      expect(req.headers["developer-token"]).toBe("dev-token-test");
      expect(JSON.parse(b.toString()).query).toMatch(/FROM campaign WHERE campaign\.id = 987654 AND segments\.date BETWEEN/);
      res.writeHead(200).end(JSON.stringify([{ results: [
        { segments: { date: "2026-12-15" }, metrics: { costMicros: "1500000000", impressions: "20000", clicks: "300", conversions: 4, conversionsValue: 60000 } },
        { segments: { date: "2026-12-16" }, metrics: { costMicros: "1000000000", impressions: "15000", clicks: "200", conversions: 1, conversionsValue: 15000 } },
      ] }]));
    }, "GOOGLE_ADS_BASE_OVERRIDE");
    expect(await syncGoogleAds(ws, "Africa/Lagos")).toEqual({ plans: 1, rows: 2 });
    await syncGoogleAds(ws, "Africa/Lagos"); // idempotent
    const rows = await q<{ spend: string; revenue: string; source: string }>(`SELECT spend, revenue, source FROM ad_results WHERE plan_id=$1 ORDER BY period_start`, [plan!.id]);
    expect(rows).toEqual([{ spend: "1500.00", revenue: "60000.00", source: "google_ads_api" }, { spend: "1000.00", revenue: "15000.00", source: "google_ads_api" }]);
    expect(paths.every((p) => p.endsWith("/v22/customers/1234567890/googleAds:searchStream"))).toBe(true);
  });
});

describe("growth intelligence", () => {
  it("YouTube audience composition from the Analytics API (SIMULATED API)", async () => {
    const yt = await seedConnection(ws, { provider: "youtube", scopes: ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/yt-analytics.readonly"] });
    await q(`UPDATE social_connections SET author_urn='youtube:channel:UCx' WHERE id=$1`, [yt]);
    await simulate((req, _b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.searchParams.get("dimensions") === "ageGroup,gender") return res.writeHead(200).end(JSON.stringify({ rows: [["age25-34", "male", 31.5], ["age25-34", "female", 22.1]] }));
      res.writeHead(200).end(JSON.stringify({ rows: [["NG", 5400], ["GH", 600]] }));
    }, "YOUTUBE_ANALYTICS_BASE_OVERRIDE");
    expect(await youtubeAudience(ws)).toMatchObject({ demographics: [{ ageGroup: "age25-34", gender: "male", viewerPercentage: 31.5 }, { gender: "female" }], countries: [{ country: "NG", views: 5400 }, { country: "GH" }] });
  });
  it("returns null audience without a YouTube connection; campaign effectiveness from first-party conversions", async () => {
    expect(await youtubeAudience(ws)).toBeNull();
    const conn = await seedConnection(ws);
    const product = await seedProduct(ws);
    const camp = await q1<{ id: string }>(`INSERT INTO campaigns(workspace_id, connection_id, name, product_ids, weekdays, local_time, timezone, starts_on) VALUES ($1,$2,'C',$3,'{1}','09:00','Africa/Lagos',current_date) RETURNING id`, [ws, conn, [product]]);
    const post = await q1<{ id: string }>(`INSERT INTO posts(workspace_id, connection_id, campaign_id, status) VALUES ($1,$2,$3,'DRAFT') RETURNING id`, [ws, conn, camp!.id]);
    const link = await createTrackedLink(ws, owner, { destinationUrl: "https://example.com/b", postId: post!.id });
    await q(`INSERT INTO link_clicks(link_id, device) VALUES ($1,'mobile'),($1,'bot')`, [link.id]);
    await recordConversion(ws, { occurredAt: new Date(), revenue: 15000, currency: "NGN", linkCode: link.code, source: "owner_entered" }, "t");
    const gi = await growthIntelligence(ws, "Africa/Lagos");
    expect(gi.campaigns[0]).toMatchObject({ name: "C", clicks: 1, conversions: 1, revenue: 15000 });
  });
  it("prepares A/B variations as drafts awaiting approval (never scheduled)", async () => {
    const conn = await seedConnection(ws);
    const product = await seedProduct(ws);
    const r = await prepareVariations(ws, owner, { productId: product, connectionId: conn, angles: ["practical-tip", "book-feature"] });
    expect(r.postIds).toHaveLength(2);
    const rows = await q<{ status: string; scheduled_at: Date | null; arm: string }>(`SELECT p.status, p.scheduled_at, r.generator->>'arm' arm FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id ORDER BY arm`);
    expect(rows).toEqual([{ status: "AWAITING_APPROVAL", scheduled_at: null, arm: "A" }, { status: "AWAITING_APPROVAL", scheduled_at: null, arm: "B" }]);
  });
});
