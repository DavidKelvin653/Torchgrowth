import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { q, q1, tx } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { dispatchDueBots, listBots, listFindings, runBot, updateBot } from "@/domain/bots/runtime";
import { BOTS } from "@/domain/bots/registry";
import { createTrackedLink, recordConversion, resolveClick, verifyWebhookSignature } from "@/domain/conversions";
import { buildDailyReport } from "@/domain/reports";
import { createPost, approvePost } from "@/domain/posts";
import { fakeLinkedIn as fakeServer, resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string;
let servers: { close: () => Promise<void> }[] = [];
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
});
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
  for (const k of ["YOUTUBE_API_BASE_OVERRIDE", "GITHUB_API_BASE_OVERRIDE"]) delete process.env[k];
  resetEnvCache();
});

async function youtubeConn() {
  const id = await seedConnection(ws, { provider: "youtube", scopes: ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"], sub: "UCownchannel000001" });
  await q(`UPDATE social_connections SET author_urn='youtube:channel:UCownchannel000001' WHERE id=$1`, [id]);
  return id;
}
async function simulate(h: Parameters<typeof fakeServer>[0], env: string) {
  const s = await fakeServer(h);
  servers.push(s);
  process.env[env] = s.base;
  resetEnvCache();
}
async function publication(conn: string, provider: string, metrics: Record<string, number> | null, hoursAgo = 48, caption = `Post ${Math.random()}`) {
  const { post, revision } = await tx(async (c) => {
    const r = await createPost(c, { workspaceId: ws, connectionId: conn, productId: null, userId: owner, actor: "t", revision: { caption, hashtags: [], mediaAssetId: null, destinationUrl: null, source: "manual" } });
    await approvePost(c, ws, r.post.id, `user:${owner}`);
    return r;
  });
  await q(`UPDATE posts SET status='PROVIDER_ACCEPTED', updated_at = now() - make_interval(hours => $2) WHERE id=$1`, [post.id, hoursAgo]);
  await q(`INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, accepted_at, evidence_level) SELECT $1,$2,$3,$4,$5,author_urn,$6, now() - make_interval(hours => $7),'PROVIDER_ACCEPTED' FROM social_connections WHERE id=$3`,
    [ws, post.id, conn, revision.id, provider, `VID${Math.random().toString(36).slice(2, 10)}`, hoursAgo]);
  if (metrics) await q(`INSERT INTO post_metrics(workspace_id, post_id, source, impressions, views, reactions, comments, avg_view_pct) VALUES ($1,$2,'owner_entered',$3,$4,$5,$6,$7)`,
    [ws, post.id, metrics.impressions ?? null, metrics.views ?? null, metrics.reactions ?? 0, metrics.comments ?? 0, metrics.avgViewPct ?? null]);
  return post.id;
}

describe("bot runtime", () => {
  it("creates all ten bots disabled; dispatch only enqueues enabled, due bots once", async () => {
    const bots = await listBots(ws);
    expect(bots.map((b) => b.bot)).toEqual(["performance", "trends", "competitor", "conversion", "advertising", "github", "opportunity", "feedback", "strategy", "guardian"]);
    expect(bots.every((b) => !b.enabled)).toBe(true);
    expect(await dispatchDueBots()).toBe(0);
    await updateBot(ws, "guardian", owner, { enabled: true, intervalMinutes: 30 });
    const [a, b] = await Promise.all([dispatchDueBots(), dispatchDueBots()]);
    expect(a + b).toBe(1);
    expect(await dispatchDueBots()).toBe(0); // next_run_at moved 30 minutes ahead
    expect((await q(`SELECT 1 FROM graphile_worker.jobs WHERE task_identifier='bot_run'`)).length).toBe(1);
  });
  it("skips with an honest reason when a bot's data source is unavailable", async () => {
    const r = await runBot(ws, "trends", { manual: true });
    expect(r).toMatchObject({ status: "skipped", summary: "Needs a connected, confirmed youtube account" });
    expect((await q1<{ last_status: string }>(`SELECT last_status FROM bots WHERE workspace_id=$1 AND bot='trends'`, [ws]))!.last_status).toBe("needs_connection");
  });
  it("enforces the daily run limit and backs off exponentially after errors", async () => {
    await listBots(ws);
    await q(`UPDATE bots SET daily_run_limit=1, enabled=true WHERE workspace_id=$1 AND bot='github'`, [ws]);
    await simulate((_req, _b, res) => res.writeHead(500).end(), "GITHUB_API_BASE_OVERRIDE");
    const orig = BOTS.github.run;
    BOTS.github.run = async () => { throw new Error("GitHub unreachable"); };
    try {
      expect((await runBot(ws, "github")).status).toBe("error");
      const b = await q1<{ consecutive_failures: number; backoff_until: Date }>(`SELECT consecutive_failures, backoff_until FROM bots WHERE workspace_id=$1 AND bot='github'`, [ws]);
      expect(b!.consecutive_failures).toBe(1);
      expect(b!.backoff_until.getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
      expect((await runBot(ws, "github")).summary).toBe("daily run limit reached");
    } finally { BOTS.github.run = orig; }
    const runs = await q<{ status: string }>(`SELECT status FROM bot_runs WHERE workspace_id=$1 ORDER BY id`, [ws]);
    expect(runs.map((r) => r.status)).toEqual(["error", "skipped"]);
  });
});

describe("individual bots", () => {
  it("Performance: high performers, declines and weak retention from real metrics", async () => {
    const yt = await youtubeConn();
    for (let i = 0; i < 10; i++) await publication(yt, "youtube", { views: 1000, reactions: i < 5 ? 10 : 60, comments: 0, avgViewPct: i === 0 ? 22 : 55 }, 24 * (i + 1));
    await listBots(ws);
    const r = await runBot(ws, "performance", { manual: true });
    expect(r.status).toBe("ok");
    const f = await listFindings(ws, { bot: "performance" });
    expect(f.some((x) => x.kind === "decline" && /down \d+%/.test(x.title))).toBe(true);
    expect(f.filter((x) => x.kind === "top_post").length).toBeGreaterThan(0);
    expect(f.some((x) => x.kind === "retention")).toBe(true);
    await runBot(ws, "performance", { manual: true });
    expect((await listFindings(ws, { bot: "performance" })).length).toBe(f.length); // deduplicated
  });
  it("Trends: emerging topics from YouTube's most-popular chart (SIMULATED API)", async () => {
    await youtubeConn();
    await simulate((req, _b, res) => {
      expect(req.url).toMatch(/\/youtube\/v3\/videos\?part=snippet,statistics&chart=mostPopular&maxResults=50&regionCode=NG/);
      res.writeHead(200).end(JSON.stringify({ items: [
        { id: "a", snippet: { title: "Personal finance tips for small business owners" }, statistics: { viewCount: "90000" } },
        { id: "b", snippet: { title: "Small business cash flow explained" }, statistics: { viewCount: "50000" } },
        { id: "c", snippet: { title: "Cash flow mistakes small business owners make" }, statistics: { viewCount: "70000" } },
      ] }));
    }, "YOUTUBE_API_BASE_OVERRIDE");
    await listBots(ws);
    expect((await runBot(ws, "trends", { manual: true })).status).toBe("ok");
    const topics = await q<{ topic: string }>(`SELECT topic FROM trend_topics WHERE workspace_id=$1`, [ws]);
    expect(topics.map((t) => t.topic)).toEqual(expect.arrayContaining(["small business", "cash flow"]));
    expect((await listFindings(ws, { bot: "trends" })).some((f) => f.title.includes("small business"))).toBe(true);
    expect((await q1<{ units: number }>(`SELECT units FROM api_quota_usage`))!.units).toBe(1);
  });
  it("Competitor: snapshots public channel stats and reports new uploads (SIMULATED API)", async () => {
    await youtubeConn();
    await q(`INSERT INTO competitors(workspace_id, platform, external_id, label) VALUES ($1,'youtube','UCcompetitor000001','Rival Money')`, [ws]);
    let uploads = [{ contentDetails: { videoId: "v1" }, snippet: { title: "Old video" } }];
    await simulate((req, _b, res) => {
      if (req.url!.startsWith("/youtube/v3/channels")) return res.writeHead(200).end(JSON.stringify({ items: [{ id: "UCcompetitor000001", statistics: { subscriberCount: "10000", videoCount: "50", viewCount: "900000" }, contentDetails: { relatedPlaylists: { uploads: "UUcomp" } } }] }));
      if (req.url!.startsWith("/youtube/v3/videos")) return res.writeHead(200).end(JSON.stringify({ items: [{ id: "v1", statistics: { viewCount: "700", likeCount: "9" } }] }));
      res.writeHead(200).end(JSON.stringify({ items: uploads }));
    }, "YOUTUBE_API_BASE_OVERRIDE");
    await listBots(ws);
    expect((await runBot(ws, "competitor", { manual: true })).status).toBe("ok");
    uploads = [{ contentDetails: { videoId: "v2" }, snippet: { title: "Budgeting for founders" } }, ...uploads];
    await runBot(ws, "competitor", { manual: true });
    expect((await listFindings(ws, { bot: "competitor" })).map((f) => f.title)).toContain("Rival Money published: Budgeting for founders");
    expect((await q(`SELECT 1 FROM competitor_snapshots`)).length).toBe(2);
    const last = (await q1<{ recent: object[] }>(`SELECT recent FROM competitor_snapshots ORDER BY captured_at DESC LIMIT 1`))!.recent; expect(last[0]).not.toHaveProperty("views"); expect(last[1]).toMatchObject({ videoId: "v1", views: 700, likes: 9 }); expect(last[1]).not.toHaveProperty("comments");
  });
  it("Feedback: unanswered questions on own videos; never posts replies (SIMULATED API)", async () => {
    const yt = await youtubeConn();
    await publication(yt, "youtube", null, 10);
    const methods: string[] = [];
    await simulate((req, _b, res) => {
      methods.push(req.method!);
      res.writeHead(200).end(JSON.stringify({ items: [
        { id: "c1", snippet: { totalReplyCount: 0, topLevelComment: { snippet: { textOriginal: "How do I price my services?", authorDisplayName: "Ada" } } } },
        { id: "c2", snippet: { totalReplyCount: 0, topLevelComment: { snippet: { textOriginal: "This was really helpful, thanks" } } } },
      ] }));
    }, "YOUTUBE_API_BASE_OVERRIDE");
    await listBots(ws);
    const r = await runBot(ws, "feedback", { manual: true });
    expect(r.summary).toMatch(/2 comments.*\(YouTube\).*1 positive.*1 questions/);
    expect((await listFindings(ws, { bot: "feedback" }))[0]!.title).toBe('Unanswered question: "How do I price my services?"');
    expect(methods.every((m) => m === "GET")).toBe(true);
  });
  it("Conversion: tracked links count human clicks; webhook signatures are verified", async () => {
    const link = await createTrackedLink(ws, owner, { destinationUrl: "https://example.com/book", label: "Book link" });
    expect(await resolveClick(link.code, "https://www.linkedin.com/feed/", "Mozilla/5.0 (Linux; Android 14) Mobile")).toBe("https://example.com/book");
    expect(await resolveClick("nonexistent", null, null)).toBeNull();
    await q(`INSERT INTO link_clicks(link_id, device) SELECT $1, 'mobile' FROM generate_series(1, 60)`, [link.id]);
    await listBots(ws);
    expect((await runBot(ws, "conversion", { manual: true })).status).toBe("ok");
    expect((await listFindings(ws, { bot: "conversion" }))[0]!.title).toMatch(/61 clicks, no recorded sales/);
    await recordConversion(ws, { occurredAt: new Date(), revenue: 15000, currency: "NGN", linkCode: link.code, externalRef: "order-1", source: "webhook" }, "webhook");
    expect((await recordConversion(ws, { occurredAt: new Date(), revenue: 15000, currency: "NGN", linkCode: link.code, externalRef: "order-1", source: "webhook" }, "webhook")).duplicate).toBe(true);
    process.env.CONVERSION_WEBHOOK_SECRET = "whsec_test";
    resetEnvCache();
    const raw = JSON.stringify({ ref: "x" });
    expect(verifyWebhookSignature(raw, `sha256=${createHmac("sha256", "whsec_test").update(raw).digest("hex")}`)).toBe(true);
    expect(verifyWebhookSignature(raw, "sha256=deadbeef")).toBe(false);
    delete process.env.CONVERSION_WEBHOOK_SECRET;
  });
  it("Advertising: flags ROAS below 1 from recorded results; never spends", async () => {
    const p = await q1<{ id: string }>(`INSERT INTO ad_budget_plans(workspace_id, name, platform, objective, currency, total_budget, starts_on, ends_on) VALUES ($1,'Launch','Meta','conversions','NGN',30000,current_date - 5, current_date + 20) RETURNING id`, [ws]);
    await q(`INSERT INTO ad_results(workspace_id, plan_id, period_start, period_end, spend, clicks, conversions, revenue) VALUES ($1,$2,current_date-5,current_date-1,6000,40,1,4000)`, [ws, p!.id]);
    await listBots(ws);
    expect((await runBot(ws, "advertising", { manual: true })).status).toBe("ok");
    expect((await listFindings(ws, { bot: "advertising" })).map((f) => f.kind)).toContain("low_roas");
  });
  it("GitHub: security advisories for installed packages (SIMULATED API)", async () => {
    await simulate((req, _b, res) => {
      if (req.url!.startsWith("/advisories") && req.url!.includes("sharp")) return res.writeHead(200).end(JSON.stringify([{ ghsa_id: "GHSA-test-0001", summary: "Example issue", severity: "high", html_url: "https://github.com/advisories/GHSA-test-0001" }]));
      if (req.url!.startsWith("/advisories")) return res.writeHead(200).end("[]");
      res.writeHead(200).end(JSON.stringify({ tag_name: "v99.0.0" }));
    }, "GITHUB_API_BASE_OVERRIDE");
    await listBots(ws);
    expect((await runBot(ws, "github", { manual: true })).status).toBe("ok");
    const f = await listFindings(ws, { bot: "github" });
    expect(f[0]).toMatchObject({ severity: "danger", kind: "security_advisory" });
    expect(f.some((x) => x.kind === "major_release")).toBe(true);
  });
  it("Strategy: prepares at most N experiment drafts that wait for approval and are never scheduled", async () => {
    await seedConnection(ws);
    await seedProduct(ws);
    await listBots(ws);
    expect((await runBot(ws, "strategy", { manual: true })).status).toBe("ok");
    const drafts = await q<{ status: string; scheduled_at: Date | null; arm: string }>(`SELECT p.status, p.scheduled_at, r.generator->>'arm' arm FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id`);
    expect(drafts).toHaveLength(2);
    expect(drafts.every((d) => d.status === "AWAITING_APPROVAL" && d.scheduled_at === null)).toBe(true);
    await updateBot(ws, "strategy", owner, { config: { maxPendingDrafts: 3 } });
    await runBot(ws, "strategy", { manual: true });
    expect((await q(`SELECT 1 FROM posts`)).length).toBe(3); // capped
    expect((await q(`SELECT 1 FROM graphile_worker.jobs WHERE task_identifier='publish_post'`)).length).toBe(0);
  });
  it("Guardian: pauses a campaign after 3 consecutive failed posts (protective only)", async () => {
    const conn = await seedConnection(ws);
    const product = await seedProduct(ws);
    const camp = await q1<{ id: string }>(`INSERT INTO campaigns(workspace_id, connection_id, name, product_ids, weekdays, local_time, timezone, starts_on, status, authorized_policy_version) VALUES ($1,$2,'Daily',$3,'{1}','09:00','Africa/Lagos',current_date,'ACTIVE',1) RETURNING id`, [ws, conn, [product]]);
    for (let i = 0; i < 3; i++) await q(`INSERT INTO posts(workspace_id, connection_id, campaign_id, status) VALUES ($1,$2,$3,'FAILED')`, [ws, conn, camp!.id]);
    await listBots(ws);
    expect((await runBot(ws, "guardian", { manual: true })).status).toBe("ok");
    expect((await q1<{ status: string }>(`SELECT status FROM campaigns WHERE id=$1`, [camp!.id]))!.status).toBe("PAUSED");
    expect((await q1<{ actor: string }>(`SELECT actor FROM audit_events WHERE action='campaign.auto_pause'`))!.actor).toBe("bot:guardian");
  });
  it("Opportunity + daily report work from real data only", async () => {
    await listBots(ws);
    expect((await runBot(ws, "opportunity", { manual: true })).status).toBe("ok");
    expect((await listFindings(ws, { bot: "opportunity" })).map((f) => f.kind)).toContain("calendar_gap");
    const rep = await buildDailyReport(ws, "Africa/Lagos", new Date().toISOString().slice(0, 10));
    expect(rep).toMatchObject({ published: [], conversions: { count: 0, revenue: 0 } });
    expect(rep.findings.info).toBeGreaterThan(0);
  });
});
