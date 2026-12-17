import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { q, q1, tx } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { authForDispatch, completeConnect, confirmConnection, startConnect } from "@/domain/connections";
import { ingestUpload } from "@/domain/assets";
import { approvePost, createPost, schedulePost } from "@/domain/posts";
import { publishPost } from "@/domain/publish";
import { validatePlatformOptions } from "@/domain/platform-content";
import { collectMetrics } from "@/domain/analytics";
import { runBot } from "@/domain/bots/runtime";
import { InstagramAdapter, captionProblems, instagramCaption, validateInstagramOptions } from "@/providers/instagram/adapter";
import { signMediaToken } from "@/lib/signed-media";
import { GET as publicMedia } from "@/app/api/media/public/[token]/route";
import { fakeLinkedIn as fakeServer, postStatus, resetDb, seedImageAsset, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED Instagram Graph API on 127.0.0.1. Request/response shapes follow Meta's "Publish Content" guide and the
// IG User Media / Media Publish / Content Publishing Limit / IG Media Insights references. This does not prove live behaviour.
const IG = "17841400000000001";
const auth = { accessToken: "IGAAtoken", authorUrn: `instagram:user:${IG}`, connectionId: "" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ig-"));
const img = (id = "11111111-1111-4111-8111-111111111111") => ({ assetId: id, path: "/dev/null", mime: "image/png", byteSize: 1000, kind: "rendered_image", width: 1080, height: 1350, durationMs: null });
const vid = { assetId: "22222222-2222-4222-8222-222222222222", path: "/dev/null", mime: "video/mp4", byteSize: 1000, kind: "video", width: 1080, height: 1920, durationMs: 20_000 };
const noSleep = { pollIntervalMs: 0, sleep: async () => {} };

let owner: string, ws: string, servers: { close: () => Promise<void> }[] = [];
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  Object.assign(process.env, { INSTAGRAM_APP_ID: "990602627938098", INSTAGRAM_APP_SECRET: "ig-secret", INSTAGRAM_REDIRECT_URI: "http://localhost:3000/api/connections/instagram/callback" });
  resetEnvCache();
});
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
  for (const k of ["INSTAGRAM_API_BASE_OVERRIDE", "INSTAGRAM_OAUTH_BASE_OVERRIDE"]) delete process.env[k];
  resetEnvCache();
});

type H = (req: import("node:http").IncomingMessage, body: Buffer, res: import("node:http").ServerResponse) => void;
const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
async function meta(h: H) {
  const s = await fakeServer(h);
  servers.push(s);
  process.env.INSTAGRAM_API_BASE_OVERRIDE = s.base;
  process.env.INSTAGRAM_OAUTH_BASE_OVERRIDE = s.base;
  resetEnvCache();
  return s;
}

/** A Graph API that records calls; containers become FINISHED after `readyAfter` status checks. */
function graph(o: { readyAfter?: number; status?: string; publish?: (res: import("node:http").ServerResponse, req: import("node:http").IncomingMessage) => boolean; quota?: number; containerStatusAfterPublish?: string } = {}) {
  const calls: string[] = [];
  const bodies: Record<string, string>[] = [];
  let n = 0, checks = 0, published = false;
  const h: H = (req, body, res) => {
    const u = new URL(req.url!, "http://x");
    calls.push(`${req.method} ${u.pathname}`);
    expect(req.headers.authorization).toBe("Bearer IGAAtoken");
    if (u.pathname === `/v27.0/${IG}/content_publishing_limit`) return json(res, 200, { data: [{ quota_usage: o.quota ?? 3, config: { quota_total: 50, quota_duration: 86400 } }] });
    if (req.method === "POST" && u.pathname === `/v27.0/${IG}/media`) {
      bodies.push(Object.fromEntries(new URLSearchParams(body.toString())));
      return json(res, 200, { id: String(9000 + ++n) });
    }
    if (req.method === "GET" && /^\/v27\.0\/9\d{3}$/.test(u.pathname) && u.searchParams.get("fields")?.startsWith("status_code")) {
      checks++;
      if (published) return json(res, 200, { status_code: o.containerStatusAfterPublish ?? "PUBLISHED" });
      return json(res, 200, { status_code: o.status ?? (checks > (o.readyAfter ?? 0) ? "FINISHED" : "IN_PROGRESS"), status: o.status === "ERROR" ? "Error: unsupported codec" : undefined });
    }
    if (req.method === "POST" && u.pathname === `/v27.0/${IG}/media_publish`) {
      bodies.push(Object.fromEntries(new URLSearchParams(body.toString())));
      published = true;
      if (o.publish?.(res, req)) return;
      return json(res, 200, { id: "17900000000000077" });
    }
    if (u.pathname === "/v27.0/17900000000000077") return json(res, 200, { id: "17900000000000077", permalink: "https://www.instagram.com/p/AbC123/", media_type: "IMAGE", username: "moneymechanics" });
    json(res, 404, { error: { message: "Unknown path", code: 100 } });
  };
  return { h, calls, bodies };
}

describe("Instagram content rules (from Meta's IG User Media reference)", () => {
  it("checks aspect ratio, Reel duration, carousel size and option combinations", () => {
    expect(validateInstagramOptions({ mediaType: "IMAGE" }, { kind: "image", width: 1080, height: 1350, durationMs: null })).toEqual([]);
    expect(validateInstagramOptions({ mediaType: "IMAGE" }, { kind: "image", width: 1080, height: 1920, durationMs: null })[0]).toMatch(/4:5.*1\.91:1/);
    expect(validateInstagramOptions({ mediaType: "REELS" }, { kind: "video", width: 1080, height: 1920, durationMs: 2000 })).toEqual(["Reel: Reels must be at least 3 seconds long"]);
    expect(validateInstagramOptions({ mediaType: "REELS", altText: "x" }, { kind: "video", width: 1080, height: 1920, durationMs: 5000 })).toContain("Instagram does not support alt text on Reels");
    expect(validateInstagramOptions({ mediaType: "CAROUSEL" }, { kind: "image", width: 1080, height: 1080, durationMs: null })).toEqual(["A carousel needs at least 2 items"]);
    const many = Array.from({ length: 20 }, () => ({ kind: "image", width: 1080, height: 1080, durationMs: null }));
    expect(validateInstagramOptions({ mediaType: "CAROUSEL" }, many[0]!, many)).toContain("A carousel can have at most 20 items");
    expect(validateInstagramOptions({ mediaType: "IMAGE", shareToFeed: true }, { kind: "image", width: 1080, height: 1080, durationMs: null })).toContain("Cover and feed sharing settings apply to Reels only");
  });
  it("builds captions with link and at most 30 unique hashtags; flags caption limits", () => {
    expect(instagramCaption("Cash flow first.", ["Finance", "#finance", "Small Biz"], "https://x.co/b")).toBe("Cash flow first.\n\nhttps://x.co/b\n\n#Finance #finance #SmallBiz");
    expect(instagramCaption("x", Array.from({ length: 40 }, (_, i) => `t${i}`), null).split(" ").length).toBe(30);
    expect(captionProblems("a".repeat(2201))[0]).toMatch(/2200/);
    expect(captionProblems(Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" "))).toContain("Instagram allows at most 30 hashtags");
  });
});

describe("Instagram Login OAuth (SIMULATED Meta endpoints)", () => {
  it("authorize URL, code exchange, long-lived token, /me identity and proactive refresh", async () => {
    const url = new URL(await startConnect("instagram", owner, ws));
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(url.searchParams.get("scope")).toBe("instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_insights");
    expect(url.searchParams.get("response_type")).toBe("code");
    const calls: string[] = [];
    await meta((req, body, res) => {
      const u = new URL(req.url!, "http://x");
      calls.push(`${req.method} ${u.pathname}`);
      if (u.pathname === "/oauth/access_token") {
        const f = new URLSearchParams(body.toString());
        expect(f.get("code")).toBe("AQBx"); // "#_" suffix stripped
        expect(f.get("grant_type")).toBe("authorization_code");
        return json(res, 200, { data: [{ access_token: "IGshort", user_id: "1020", permissions: "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights" }] });
      }
      if (u.pathname === "/access_token") {
        expect(u.searchParams.get("grant_type")).toBe("ig_exchange_token");
        expect(u.searchParams.get("access_token")).toBe("IGshort");
        return json(res, 200, { access_token: "IGlong", token_type: "bearer", expires_in: 5183944 });
      }
      if (u.pathname === "/v27.0/me") return json(res, 200, { user_id: IG, username: "moneymechanics", id: "1020" });
      if (u.pathname === "/refresh_access_token") {
        expect(u.searchParams.get("grant_type")).toBe("ig_refresh_token");
        return u.searchParams.get("access_token") === "IGlong" ? json(res, 200, { access_token: "IGrefreshed", token_type: "bearer", expires_in: 5184000 }) : json(res, 400, { error: { message: "Error validating access token: Session has expired", type: "OAuthException", code: 190 } });
      }
      json(res, 404, {});
    });
    const { connectionId } = await completeConnect("instagram", owner, { state: url.searchParams.get("state"), code: "AQBx#_", error: null });
    const c = await q1<{ provider: string; author_urn: string; display_name: string; scopes: string[]; token_expires_at: Date }>(`SELECT * FROM social_connections WHERE id=$1`, [connectionId]);
    expect(c).toMatchObject({ provider: "instagram", author_urn: `instagram:user:${IG}`, display_name: "@moneymechanics" });
    expect(c!.scopes).toContain("instagram_business_content_publish");
    expect(c!.token_expires_at.getTime()).toBeGreaterThan(Date.now() + 59 * 86400_000);
    expect(calls).toEqual(["POST /oauth/access_token", "GET /access_token", "GET /v27.0/me"]);
    await confirmConnection(owner, ws, connectionId);
    // Not near expiry: no refresh call.
    expect((await authForDispatch(ws, connectionId, `instagram:user:${IG}`)).auth.accessToken).toBe("IGlong");
    // Within 7 days of expiry: refreshed ahead of time.
    await q(`UPDATE social_connections SET token_expires_at = now() + interval '3 days' WHERE id=$1`, [connectionId]);
    expect((await authForDispatch(ws, connectionId, `instagram:user:${IG}`)).auth.accessToken).toBe("IGrefreshed");
    // Refused refresh while the token is still valid → keep using it; once expired → reconnect required.
    await q(`UPDATE social_connections SET token_expires_at = now() + interval '3 days' WHERE id=$1`, [connectionId]);
    expect((await authForDispatch(ws, connectionId, `instagram:user:${IG}`)).auth.accessToken).toBe("IGrefreshed");
    await q(`UPDATE social_connections SET token_expires_at = now() WHERE id=$1`, [connectionId]);
    await expect(authForDispatch(ws, connectionId, `instagram:user:${IG}`)).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
  });
});

describe("Instagram adapter (SIMULATED Graph API)", () => {
  it("publishes an image: limit check → container (JPEG URL) → status → media_publish → read-back", async () => {
    const g = graph();
    await meta(g.h);
    const r = await new InstagramAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "Caption #finance", platformOptions: { mediaType: "IMAGE", altText: "A chart" }, files: { main: img() } });
    expect(r).toMatchObject({ providerPostId: "17900000000000077", permalink: "https://www.instagram.com/p/AbC123/", readbackVerified: true });
    expect(g.calls).toEqual([`GET /v27.0/${IG}/content_publishing_limit`, `POST /v27.0/${IG}/media`, "GET /v27.0/9001", `POST /v27.0/${IG}/media_publish`, "GET /v27.0/17900000000000077"]);
    expect(g.bodies[0]).toMatchObject({ caption: "Caption #finance", alt_text: "A chart" });
    expect(g.bodies[0]!.image_url).toMatch(/\/api\/media\/public\/11111111-1111-4111-8111-111111111111\.\d+\.[A-Za-z0-9_-]{43}\.jpg$/);
    expect(g.bodies[1]).toEqual({ creation_id: "9001" });
  });
  it("publishes a Reel (waits for processing) and a carousel (children first, then the album container)", async () => {
    const g = graph({ readyAfter: 2 });
    await meta(g.h);
    await new InstagramAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "Reel", platformOptions: { mediaType: "REELS", shareToFeed: false, thumbOffsetMs: 1500 }, files: { main: vid } });
    expect(g.bodies[0]).toMatchObject({ media_type: "REELS", share_to_feed: "false", thumb_offset: "1500", caption: "Reel" });
    expect(g.bodies[0]!.video_url).not.toMatch(/\.jpg$/);
    expect(g.calls.filter((c) => c === "GET /v27.0/9001")).toHaveLength(3);
    const g2 = graph();
    await meta(g2.h);
    await new InstagramAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "Album", platformOptions: { mediaType: "CAROUSEL" }, files: { main: img(), items: [vid] } });
    expect(g2.bodies[0]).toMatchObject({ is_carousel_item: "true" });
    expect(g2.bodies[0]!.caption).toBeUndefined(); // captions are not supported on carousel items
    expect(g2.bodies[1]).toMatchObject({ is_carousel_item: "true", media_type: "VIDEO" });
    expect(g2.bodies[2]).toEqual({ media_type: "CAROUSEL", children: "9001,9002", caption: "Album" });
    expect(g2.bodies[3]).toEqual({ creation_id: "9003" });
  });
  it("never publishes when the 24-hour limit is used up, processing fails, or the media is still processing", async () => {
    const full = graph({ quota: 50 });
    await meta(full.h);
    await expect(new InstagramAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { mediaType: "IMAGE" }, files: { main: img() } })).rejects.toMatchObject({ kind: "rate_limited" });
    expect(full.calls).not.toContain(`POST /v27.0/${IG}/media`);
    const err = graph({ status: "ERROR" });
    await meta(err.h);
    await expect(new InstagramAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { mediaType: "REELS" }, files: { main: vid } })).rejects.toMatchObject({ kind: "validation", message: expect.stringMatching(/unsupported codec/) });
    const slow = graph({ readyAfter: 99 });
    await meta(slow.h);
    await expect(new InstagramAdapter({ ...noSleep, maxPolls: 3 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { mediaType: "REELS" }, files: { main: vid } })).rejects.toMatchObject({ kind: "not_sent" });
    for (const g of [err, slow]) expect(g.calls).not.toContain(`POST /v27.0/${IG}/media_publish`);
  });
  it("a lost media_publish response is resolved through the container status (never a blind retry)", async () => {
    const drop = (res: import("node:http").ServerResponse, req: import("node:http").IncomingMessage) => { req.socket.destroy(); void res; return true; };
    const unpublished = graph({ publish: drop, containerStatusAfterPublish: "FINISHED" });
    await meta(unpublished.h);
    await expect(new InstagramAdapter({ ...noSleep, timeoutMs: 2000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { mediaType: "IMAGE" }, files: { main: img() } })).rejects.toMatchObject({ kind: "not_sent" });
    const posted = graph({ publish: drop, containerStatusAfterPublish: "PUBLISHED" });
    await meta(posted.h);
    await expect(new InstagramAdapter({ ...noSleep, timeoutMs: 2000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { mediaType: "IMAGE" }, files: { main: img() } })).rejects.toMatchObject({ kind: "ambiguous", message: expect.stringMatching(/reports the post as published/) });
  });
  it("classifies Graph API errors by code", async () => {
    for (const [status, code, kind] of [[400, 190, "auth"], [400, 4, "rate_limited"], [403, 10, "permission"], [400, 100, "validation"], [500, 1, "not_sent"]] as const) {
      await meta((_req, _b, res) => json(res, status, { error: { message: "boom", type: "OAuthException", code } }));
      await expect(new InstagramAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { mediaType: "IMAGE" }, files: { main: img() } })).rejects.toMatchObject({ kind });
    }
  });
  it("reads insights; unavailable metrics stay null; impressions is never reported", async () => {
    await meta((req, _b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname === "/v27.0/17900000000000077") return json(res, 200, { id: "17900000000000077", media_type: "VIDEO", media_product_type: "REELS", like_count: 40, comments_count: 3 });
      if (u.pathname.endsWith("/insights") && u.searchParams.get("metric") === "ig_reels_avg_watch_time") return json(res, 200, { data: [{ name: "ig_reels_avg_watch_time", period: "lifetime", values: [{ value: 6400 }] }] });
      if (u.pathname.endsWith("/insights")) return json(res, 200, { data: [{ name: "reach", values: [{ value: 900 }] }, { name: "likes", values: [{ value: 41 }] }, { name: "saved", values: [{ value: 12 }] }, { name: "views", values: [{ value: 1500 }] }] });
      json(res, 404, {});
    });
    const m = await new InstagramAdapter().fetchPostMetrics(auth, "17900000000000077");
    expect(m).toEqual({ impressions: null, membersReached: 900, reactions: 41, comments: 3, reshares: null, clicks: null, views: 1500, saves: 12, avgViewDurationS: 6.4 });
  });
});

describe("Instagram through the real pipeline (SIMULATED API)", () => {
  it("validates options, publishes an approved image post with read-back evidence, collects metrics and reads comments", async () => {
    const asset = await seedImageAsset(ws, 1080, 1350);
    const tall = await seedImageAsset(ws, 1080, 1920);
    const ig = (await q1<{ id: string }>(
      `INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, display_name, status, scopes, token_expires_at, confirmed_at)
       VALUES ($1,'instagram',$2,$3,'@moneymechanics','ACTIVE',$4, now() + interval '50 days', now()) RETURNING id`,
      [ws, IG, `instagram:user:${IG}`, ["instagram_business_basic", "instagram_business_content_publish", "instagram_business_manage_insights", "instagram_business_manage_comments"]]))!.id;
    const { encryptSecret } = await import("@/lib/crypto");
    const enc = encryptSecret("IGAAtoken", `social_connection:${ig}`);
    await q(`UPDATE social_connections SET token_ciphertext=$2, token_key_version=$3 WHERE id=$1`, [ig, enc.ciphertext, enc.keyVersion]);
    await expect(validatePlatformOptions(ws, ig, tall, { mediaType: "IMAGE" })).rejects.toMatchObject({ code: "INSTAGRAM_OPTIONS_INVALID" });
    await expect(validatePlatformOptions(ws, ig, asset, { mediaType: "IMAGE", title: "x" })).rejects.toMatchObject({ code: "INSTAGRAM_OPTIONS_INVALID" });
    await expect(validatePlatformOptions(ws, ig, asset, { mediaType: "CAROUSEL", carouselAssetIds: [asset] })).rejects.toThrow(/once/);
    const po = await validatePlatformOptions(ws, ig, asset, { mediaType: "IMAGE", altText: "Cash flow chart" });

    const g = graph();
    await meta((req, b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname === "/v27.0/17900000000000077" && u.searchParams.get("fields")?.includes("media_product_type")) return json(res, 200, { id: "17900000000000077", media_type: "IMAGE", media_product_type: "FEED", like_count: 5, comments_count: 2 });
      if (u.pathname.endsWith("/insights")) return json(res, 200, { data: [{ name: "reach", values: [{ value: 120 }] }, { name: "saved", values: [{ value: 4 }] }] });
      if (u.pathname.endsWith("/comments")) return json(res, 200, { data: [{ id: "c1", text: "Where can I buy the book?", timestamp: "2026-12-17T10:00:00+0000" }, { id: "c2", text: "Love this, great tips" }] });
      g.h(req, b, res);
    });
    process.env.ALLOW_LIVE_PUBLISH = "true";
    resetEnvCache();
    try {
      const { postId } = await tx(async (c) => {
        const { post } = await createPost(c, { workspaceId: ws, connectionId: ig, productId: null, userId: owner, actor: "test",
          revision: { caption: "Profit is not cash.", hashtags: ["Finance"], mediaAssetId: asset, destinationUrl: null, source: "manual", platformOptions: po } });
        await approvePost(c, ws, post.id, `user:${owner}`);
        await schedulePost(c, ws, post.id, new Date(), "test");
        return { postId: post.id };
      });
      const r = await publishPost({ postId, revisionId: (await q1<{ latest_revision_id: string }>(`SELECT latest_revision_id FROM posts WHERE id=$1`, [postId]))!.latest_revision_id });
      expect(r).toMatchObject({ outcome: "accepted", providerPostId: "17900000000000077" });
      expect((await postStatus(postId)).status).toBe("PROVIDER_ACCEPTED");
      expect(await q1(`SELECT evidence_level, permalink FROM publications WHERE post_id=$1`, [postId])).toEqual({ evidence_level: "READBACK_VERIFIED", permalink: "https://www.instagram.com/p/AbC123/" });
      expect(g.bodies[0]).toMatchObject({ caption: "Profit is not cash.\n\n#Finance", alt_text: "Cash flow chart" });

      // Metrics: backdate so the first bucket is due.
      await q(`UPDATE publications SET accepted_at = now() - interval '2 days' WHERE post_id=$1`, [postId]);
      await collectMetrics({ workspaceId: ws });
      expect(await q1(`SELECT members_reached, reactions, comments, saves, impressions FROM post_metrics WHERE post_id=$1 LIMIT 1`, [postId])).toEqual({ members_reached: 120, reactions: 5, comments: 2, saves: 4, impressions: null });

      // Feedback bot reads Instagram comments (read-only).
      await q(`UPDATE publications SET accepted_at = now() - interval '1 day' WHERE post_id=$1`, [postId]);
      const run = await runBot(ws, "feedback", { manual: true });
      expect(run.status).toBe("ok");
      const f = await q<{ title: string }>(`SELECT title FROM bot_findings WHERE workspace_id=$1 AND bot='feedback'`, [ws]);
      expect(f.map((x) => x.title)).toEqual(['Question on Instagram: "Where can I buy the book?"']);
    } finally {
      process.env.ALLOW_LIVE_PUBLISH = "false";
      resetEnvCache();
    }
  }, 60000);
});

describe("signed media route", () => {
  it("serves a JPEG rendition of a PNG for Instagram and refuses JPEG renditions of video", async () => {
    const asset = await seedImageAsset(ws, 1080, 1350);
    const res = await publicMedia(new Request("http://x"), { params: Promise.resolve({ token: `${signMediaToken(asset)}.jpg` }) });
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const meta2 = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta2).toMatchObject({ format: "jpeg", width: 1080, height: 1350 });
    const png = await publicMedia(new Request("http://x"), { params: Promise.resolve({ token: signMediaToken(asset) }) });
    expect(png.headers.get("content-type")).toBe("image/png");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "v.mp4")]);
    const v = await ingestUpload(ws, owner, { name: "v.mp4", data: fs.readFileSync(path.join(dir, "v.mp4")) }, true);
    await q(`UPDATE assets SET validation_status='VALID' WHERE id=$1`, [v.id]);
    expect((await publicMedia(new Request("http://x"), { params: Promise.resolve({ token: `${signMediaToken(v.id)}.jpg` }) })).status).toBe(404);
  }, 30000);
});
