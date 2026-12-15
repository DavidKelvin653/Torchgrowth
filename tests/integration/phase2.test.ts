import { beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { q, q1, tx } from "@/lib/db";
import { collectMetrics, recordOwnerMetrics, analyticsSummary, tokenExpiryWarnings } from "@/domain/analytics";
import { armRewards, chooseAngle, optimizerStats } from "@/domain/optimizer";
import { checkConnections, cleanup } from "@/domain/ops";
import { createCarousel, ingestUpload, processTemplateVideo, requestTemplateVideo } from "@/domain/assets";
import { authorizeCampaign, materializeOccurrences, prepareNextOccurrence } from "@/domain/campaigns";
import { approvePost, createPost } from "@/domain/posts";
import { publishPost } from "@/domain/publish";
import { LinkedInRestAdapter } from "@/providers/linkedin/adapter";
import { MockProvider } from "@/providers/mock";
import { fakeLinkedIn, installMock, resetDb, seedConnection, seedOwner, seedProduct, seedScheduledPost, seedWorkspace } from "../helpers";

let owner: string, ws: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
});

async function fakePublication(conn: string, opts: { acceptedHoursAgo: number; providerPostId?: string; isMock?: boolean; angle?: string } ) {
  // Approved revisions are immutable, so the angle is set when the revision is created.
  const { postId, revisionId } = await tx(async (c) => {
    const { post, revision } = await createPost(c, { workspaceId: ws, connectionId: conn, productId: null, userId: null, actor: "test",
      revision: { caption: `Post ${Math.random()}`, hashtags: [], mediaAssetId: null, destinationUrl: null, source: "template", generator: opts.angle ? { angle: opts.angle } : {} } });
    await approvePost(c, ws, post.id, "user:test");
    return { postId: post.id, revisionId: revision.id };
  });
  await q(`UPDATE posts SET status='PROVIDER_ACCEPTED' WHERE id=$1`, [postId]);
  const c = await q1<{ author_urn: string }>(`SELECT author_urn FROM social_connections WHERE id=$1`, [conn]);
  await q(`INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, accepted_at, evidence_level, is_mock)
           VALUES ($1,$2,$3,$4,'linkedin',$5,$6, now() - make_interval(hours => $7), 'PROVIDER_ACCEPTED', $8)`,
    [ws, postId, conn, revisionId, c!.author_urn, opts.providerPostId ?? `urn:li:share:${Math.floor(Math.random() * 1e12)}`, opts.acceptedHoursAgo, opts.isMock ?? false]);
  return postId;
}

describe("analytics collection (SIMULATED LinkedIn analytics API)", () => {
  it("collects the latest due bucket once, only for connections with the analytics scope", async () => {
    const calls: string[] = [];
    const s = await fakeLinkedIn((req, _b, res) => {
      calls.push(req.url!);
      const qt = new URL(req.url!, "http://x").searchParams.get("queryType");
      const counts: Record<string, number> = { IMPRESSION: 1200, MEMBERS_REACHED: 900, REACTION: 40, COMMENT: 6, RESHARE: 3 };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ elements: [{ count: counts[qt!] }] }));
    });
    const prov = new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base });
    const withScope = await seedConnection(ws, { provider: "linkedin", scopes: ["openid", "profile", "w_member_social", "r_member_postAnalytics"] });
    const without = await seedConnection(ws, { provider: "linkedin" });
    const p1 = await fakePublication(withScope, { acceptedHoursAgo: 30 });
    await fakePublication(without, { acceptedHoursAgo: 30 });
    await fakePublication(withScope, { acceptedHoursAgo: 30, isMock: true });
    const r = await collectMetrics({ provider: () => prov });
    expect(r.collected).toBe(1);
    const m = await q1<{ bucket: string; impressions: number; reactions: number; comments: number; reshares: number; members_reached: number }>(`SELECT * FROM post_metrics WHERE post_id=$1`, [p1]);
    expect(m).toMatchObject({ bucket: "24h", impressions: 1200, reactions: 40, comments: 6, reshares: 3, members_reached: 900 });
    expect(calls[0]).toMatch(/memberCreatorPostAnalytics\?q=entity&entity=\(share:urn%3Ali%3Ashare%3A\d+\)&queryType=IMPRESSION/);
    expect((await collectMetrics({ provider: () => prov })).collected).toBe(0); // idempotent per bucket
    await s.close();
  });
  it("a 401 while reading analytics marks the connection for reconnection", async () => {
    const s = await fakeLinkedIn((_r, _b, res) => res.writeHead(401).end());
    const conn = await seedConnection(ws, { provider: "linkedin", scopes: ["w_member_social", "r_member_postAnalytics"] });
    await fakePublication(conn, { acceptedHoursAgo: 2 });
    await collectMetrics({ provider: () => new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base }) });
    expect((await q1<{ status: string }>(`SELECT status FROM social_connections WHERE id=$1`, [conn]))!.status).toBe("REAUTH_REQUIRED");
    await s.close();
  });
  it("owner-entered metrics feed the summary, labelled by source; mock receipts are excluded", async () => {
    const conn = await seedConnection(ws, { provider: "linkedin" });
    const a = await fakePublication(conn, { acceptedHoursAgo: 48, angle: "practical-tip" });
    const b = await fakePublication(conn, { acceptedHoursAgo: 72, angle: "book-feature" });
    await recordOwnerMetrics(ws, a, owner, { impressions: 1000, membersReached: null, reactions: 50, comments: 10, reshares: 0, clicks: null });
    await recordOwnerMetrics(ws, b, owner, { impressions: 1000, membersReached: null, reactions: 10, comments: 0, reshares: 0, clicks: null });
    await expect(recordOwnerMetrics(ws, a, owner, { impressions: null, membersReached: null, reactions: null, comments: null, reshares: null, clicks: null })).rejects.toMatchObject({ code: "NO_METRICS" });
    const s = await analyticsSummary(ws, "Africa/Lagos");
    expect(s).toMatchObject({ postsWithMetrics: 2, ownerEntered: 2, providerSourced: 0 });
    expect(s.byAngle[0]).toMatchObject({ key: "practical-tip", posts: 1, engagementRate: 0.06 });
    expect(s.engagementRate).toBeCloseTo(0.035);
  });
});

describe("optimizer (Thompson sampling on real signals)", () => {
  it("learns from owner feedback on generated drafts", async () => {
    const conn = await seedConnection(ws);
    for (const [angle, approve] of [["practical-tip", true], ["practical-tip", true], ["book-feature", false]] as const) {
      await tx(async (c) => {
        const { post } = await createPost(c, { workspaceId: ws, connectionId: conn, productId: null, userId: null, actor: "planner",
          revision: { caption: `Generated ${angle} ${Math.random()}`, hashtags: [], mediaAssetId: null, destinationUrl: null, source: "template", generator: { angle } } });
        if (approve) await approvePost(c, ws, post.id, `user:${owner}`);
        else await q(`UPDATE posts SET status='CANCELLED' WHERE id=$1`, [post.id], c);
      });
    }
    const { arms } = await armRewards(ws, ["practical-tip", "book-feature", "factual-offer"]);
    expect(arms.get("practical-tip")).toMatchObject({ n: 2, feedbackPosts: 2 });
    expect(arms.get("practical-tip")!.reward).toBeCloseTo(1.4);
    expect(arms.get("book-feature")!.reward).toBeCloseTo(0.15);
    expect(arms.get("factual-offer")!.n).toBe(0);
    const stats = await optimizerStats(ws, ["practical-tip", "book-feature", "factual-offer"]);
    expect(stats.arms[0]!.angle).toBe("practical-tip");
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const picks: Record<string, number> = {};
    for (let i = 0; i < 300; i++) { const p = await chooseAngle(ws, ["practical-tip", "book-feature"], rng); picks[p.angle] = (picks[p.angle] ?? 0) + 1; }
    expect(picks["practical-tip"]!).toBeGreaterThan(picks["book-feature"] ?? 0);
    expect(picks["book-feature"] ?? 0).toBeGreaterThan(0); // still explores
  });
  it("campaign planner records a Thompson selection in learn mode", async () => {
    const conn = await seedConnection(ws);
    const product = await seedProduct(ws);
    const c = await q1<{ id: string }>(`INSERT INTO campaigns(workspace_id, connection_id, name, product_ids, weekdays, local_time, timezone, starts_on, approval_mode, content_types)
      VALUES ($1,$2,'L',$3,'{1,2,3,4,5,6,7}','09:00','Africa/Lagos',(now() AT TIME ZONE 'Africa/Lagos')::date,'MANUAL','{text}') RETURNING id`, [ws, conn, [product]]);
    await authorizeCampaign(ws, c!.id, owner);
    await materializeOccurrences();
    expect(await prepareNextOccurrence()).toBe("prepared");
    const g = await q1<{ generator: { selection: { chosenBy: string } } }>(`SELECT generator FROM post_revisions`);
    expect(g!.generator.selection.chosenBy).toBe("thompson");
  });
});

describe("24/7 operations", () => {
  it("health check marks revoked tokens and records the result", async () => {
    const ok = await seedConnection(ws, { provider: "linkedin" });
    const bad = await seedConnection(ws, { provider: "linkedin" });
    const s = await fakeLinkedIn((req, _b, res) => {
      if (req.headers.authorization === "Bearer fake-access-token" && !global.__revoke) return res.writeHead(200).end(JSON.stringify({ sub: req.headers["x-sub"] ?? "" }));
      res.writeHead(401).end();
    });
    const prov = new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base });
    // Both share the fake token; revoke only for the second call.
    let calls = 0;
    const res = await checkConnections({ provider: () => ({ ...prov, getCapabilities: () => prov.getCapabilities(), checkConnection: async (auth: { accessToken: string; authorUrn: string; connectionId: string }) => (++calls === 1 ? { ok: true, detail: "Token accepted by LinkedIn" } : prov.checkConnection({ ...auth, accessToken: "revoked" })) }) as never });
    expect(res.map((r) => r.ok)).toEqual([true, false]);
    expect((await q1<{ status: string; last_check_ok: boolean }>(`SELECT status, last_check_ok FROM social_connections WHERE id=$1`, [ok]))).toMatchObject({ status: "ACTIVE", last_check_ok: true });
    expect((await q1<{ status: string }>(`SELECT status FROM social_connections WHERE id=$1`, [bad]))!.status).toBe("REAUTH_REQUIRED");
    await s.close();
  });
  it("token expiry warnings are sent once per threshold", async () => {
    await seedConnection(ws, { provider: "linkedin", expiresInSec: 3 * 86400 });
    expect(await tokenExpiryWarnings()).toBe(1);
    expect(await tokenExpiryWarnings()).toBe(0);
    expect((await q1<{ message: string }>(`SELECT message FROM notifications WHERE kind='token_expiring'`))!.message).toMatch(/expires in 3 day/);
  });
  it("cleanup removes expired operational rows", async () => {
    await q(`INSERT INTO rate_limits(key, count, window_start) VALUES ('old', 1, now() - interval '3 days'), ('new', 1, now())`);
    const r = await cleanup();
    expect(r.rateLimits).toBe(1);
    expect((await q(`SELECT key FROM rate_limits`)).map((x) => (x as { key: string }).key)).toEqual(["new"]);
  });
});

describe("carousel documents", () => {
  it("renders a multi-page PDF with slide previews and publishes it as a document post", async () => {
    const mock = installMock();
    const r = await createCarousel(ws, owner, { brandName: "MM", title: "5 money habits", subtitle: "From Money Mechanics", points: ["Track cash weekly", "Price for profit", "Separate accounts"], cta: "Get the book" });
    expect(r.pages).toBe(5);
    const doc = await q1<{ storage_key: string; mime: string; kind: string }>(`SELECT * FROM assets WHERE id=$1`, [r.documentAssetId]);
    expect(doc).toMatchObject({ mime: "application/pdf", kind: "rendered_document" });
    const pdf = fs.readFileSync(path.resolve(process.env.ASSET_ROOT!, doc!.storage_key)).toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf.match(/\/Type \/Page\b/g)?.length).toBe(5);
    expect(r.slideAssetIds).toHaveLength(5);
    const conn = await seedConnection(ws);
    const { postId, revisionId } = await seedScheduledPost(ws, conn, { mediaAssetId: r.documentAssetId, caption: "5 money habits that compound\nMore text" });
    expect((await publishPost({ postId, revisionId }, { mediaPollDelayMs: 1 })).outcome).toBe("accepted");
    expect(mock.calls.publish[0]!.media).toMatchObject({ kind: "document", title: "5 money habits that compound" });
  });
  it("LinkedIn adapter uploads documents via /rest/documents (SIMULATED API)", async () => {
    const urls: string[] = [];
    const s = await fakeLinkedIn((req, _b, res) => {
      urls.push(`${req.method} ${req.url}`);
      if (req.url === "/rest/documents?action=initializeUpload") return res.writeHead(200).end(JSON.stringify({ value: { uploadUrl: `http://${req.headers.host}/up`, document: "urn:li:document:D1" } }));
      res.writeHead(201).end();
    });
    const f = path.join(os.tmpdir(), `d-${process.pid}.pdf`);
    fs.writeFileSync(f, "%PDF-1.3");
    const r = await new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base }).uploadMedia({ auth: { accessToken: "t", authorUrn: "urn:li:person:a", connectionId: "c" }, kind: "document", filePath: f, byteSize: 8, mime: "application/pdf" });
    expect(r.mediaUrn).toBe("urn:li:document:D1");
    expect(urls).toEqual(["POST /rest/documents?action=initializeUpload", "PUT /up"]);
    await s.close();
  });
  it("rejects a carousel with no points", async () => {
    await expect(createCarousel(ws, owner, { brandName: "MM", title: "T", points: [] })).rejects.toMatchObject({ code: "CAROUSEL_INVALID" });
  });
});

describe("video upgrades: motion and owner-licensed audio", () => {
  it("accepts a licensed audio upload and mixes it (faded, normalized) into the template video", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "au-"));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=30", "-c:a", "libmp3lame", "-b:a", "128k", path.join(dir, "track.mp3")]);
    const data = fs.readFileSync(path.join(dir, "track.mp3"));
    await expect(ingestUpload(ws, owner, { name: "track.mp3", data }, false)).rejects.toMatchObject({ code: "ASSET_RIGHTS_UNCONFIRMED" });
    const audio = await ingestUpload(ws, owner, { name: "track.mp3", data }, true);
    expect(audio).toMatchObject({ kind: "audio", validation_status: "VALID", mime: "audio/mpeg" });
    const spec = { productId: null, headline: "Separate your accounts", benefits: ["Clear numbers"], cta: "Learn more", motion: true, audioAssetId: audio.id };
    const a = await requestTemplateVideo(ws, owner, spec);
    await processTemplateVideo({ assetId: a.id, ...spec });
    const row = (await q1<{ validation_status: string; validation_error: string | null; storage_key: string }>(`SELECT * FROM assets WHERE id=$1`, [a.id]))!;
    expect(row.validation_error).toBeNull();
    const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "csv=p=0", path.resolve(process.env.ASSET_ROOT!, row.storage_key)]).toString().trim().split("\n").sort();
    expect(streams).toEqual(["aac,audio", "h264,video"]);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180000);
});

declare global { var __revoke: boolean | undefined; }
void MockProvider;
