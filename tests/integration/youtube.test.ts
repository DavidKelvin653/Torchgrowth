import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { q, q1, tx } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { YouTubeAdapter, validateYouTubeOptions, youtubeDescription } from "@/providers/youtube/adapter";
import { ingestUpload } from "@/domain/assets";
import { approvePost, createPost, schedulePost } from "@/domain/posts";
import { authForDispatch } from "@/domain/connections";
import { checkConnections } from "@/domain/ops";
import { publishPost } from "@/domain/publish";
import { validatePlatformOptions } from "@/domain/platform-content";
import { fakeLinkedIn as fakeServer, postStatus, resetDb, seedConnection, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED Google APIs on 127.0.0.1. Shapes follow Google's discovery documents; this does not prove live behaviour.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yt-"));
const vid = path.join(dir, "v.mp4");
fs.writeFileSync(vid, Buffer.alloc(300_000, 7));
const auth = { accessToken: "ya29.t", authorUrn: "youtube:channel:UCabcdefghij123456", connectionId: "" };
const file = { assetId: "a", path: vid, mime: "video/mp4", byteSize: 300_000, kind: "video", width: 1080, height: 1920, durationMs: 20_000 };
const opts = { title: "Separate business and personal money", privacyStatus: "public", madeForKids: false, format: "short", tags: ["finance"] };

let ws: string, owner: string, servers: { close: () => Promise<void> }[] = [];
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  auth.connectionId = await seedConnection(ws);
});
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
  for (const k of ["YOUTUBE_UPLOAD_BASE_OVERRIDE", "YOUTUBE_API_BASE_OVERRIDE", "YOUTUBE_ANALYTICS_BASE_OVERRIDE"]) delete process.env[k];
  resetEnvCache();
});

type H = (req: import("node:http").IncomingMessage, body: Buffer, res: import("node:http").ServerResponse) => void;
async function google(h: H) {
  const s = await fakeServer(h);
  servers.push(s);
  process.env.YOUTUBE_UPLOAD_BASE_OVERRIDE = s.base;
  process.env.YOUTUBE_API_BASE_OVERRIDE = s.base;
  process.env.YOUTUBE_ANALYTICS_BASE_OVERRIDE = s.base;
  resetEnvCache();
  return s;
}

it("checks a read-only channel without granting upload rights", async () => {
  const sub = "UCabcdefghij123456";
  const id = await seedConnection(ws, { provider: "youtube", sub, scopes: [
    "https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly",
  ] });
  await q("UPDATE social_connections SET author_urn=$2 WHERE id=$1", [id, auth.authorUrn]);
  const calls: string[] = [];
  await google((req, _body, res) => {
    calls.push(req.method + " " + req.url);
    res.end(JSON.stringify({ items: [{ id: sub }] }));
  });
  expect(await checkConnections({ onlyId: id, workspaceId: ws })).toEqual([{ id, ok: true, detail: "Token accepted by YouTube" }]);
  await expect(authForDispatch(ws, id, auth.authorUrn)).rejects.toMatchObject({ code: "MISSING_SCOPE" });
  expect(calls).toEqual(["GET /youtube/v3/channels?part=id&mine=true"]);
});

function standard(opts2: { finalStatus?: number; dropFinal?: boolean; statusAfterDrop?: number; thumb?: number; privacy?: string } = {}) {
  const calls: string[] = [];
  let dropped = false;
  const h: H = (req, body, res) => {
    calls.push(`${req.method} ${req.url!.split("?")[0]}${req.headers["content-range"] ? ` ${req.headers["content-range"]}` : ""}`);
    if (req.url!.startsWith("/upload/youtube/v3/videos?uploadType=resumable")) {
      const meta = JSON.parse(body.toString());
      expect(meta.status).toMatchObject({ privacyStatus: "public", selfDeclaredMadeForKids: false });
      expect(req.headers["x-upload-content-length"]).toBe("300000");
      return res.writeHead(200, { location: `http://${req.headers.host}/session/1` }).end();
    }
    if (req.url === "/session/1" && req.headers["content-range"] === "bytes */300000") {
      return opts2.statusAfterDrop === 308 ? res.writeHead(308, { range: "bytes=0-99999" }).end() : res.writeHead(opts2.statusAfterDrop ?? 201, { "content-type": "application/json" }).end(JSON.stringify({ id: "VID123" }));
    }
    if (req.url === "/session/1") {
      if (opts2.dropFinal && !dropped) { dropped = true; req.socket.destroy(); return; }
      return res.writeHead(opts2.finalStatus ?? 201, { "content-type": "application/json" }).end(JSON.stringify({ id: "VID123" }));
    }
    if (req.url!.startsWith("/upload/youtube/v3/thumbnails/set")) return res.writeHead(opts2.thumb ?? 200).end("{}");
    if (req.url!.startsWith("/youtube/v3/videos?part=status")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ items: [{ snippet: { channelId: "UCabcdefghij123456" }, status: { privacyStatus: opts2.privacy ?? "public" } }] }));
    res.writeHead(404).end();
  };
  return { h, calls };
}

describe("multi-chunk upload (308 Resume Incomplete between chunks)", () => {
  it("uploads 300 KB in two 256 KiB chunks", async () => {
    const calls: string[] = [];
    await google((req, b, res) => {
      calls.push(`${req.method} ${req.url!.split("?")[0]} ${req.headers["content-range"] ?? ""}`.trim());
      if (req.url!.startsWith("/upload/youtube/v3/videos")) return res.writeHead(200, { location: `http://${req.headers.host}/session/1` }).end();
      if (req.headers["content-range"] === "bytes 0-262143/300000") { expect(b.length).toBe(262144); return res.writeHead(308, { range: "bytes=0-262143" }).end(); }
      if (req.headers["content-range"] === "bytes 262144-299999/300000") return res.writeHead(201).end(JSON.stringify({ id: "VIDMULTI" }));
      if (req.url!.startsWith("/youtube/v3/videos")) return res.writeHead(200).end(JSON.stringify({ items: [] }));
      res.writeHead(500).end();
    });
    const r = await new YouTubeAdapter({ dailyQuota: 10000, chunkSize: 256 * 1024 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "d", platformOptions: opts, files: { main: file } });
    expect(r.providerPostId).toBe("VIDMULTI");
    expect(calls.filter((c) => c.startsWith("PUT"))).toEqual(["PUT /session/1 bytes 0-262143/300000", "PUT /session/1 bytes 262144-299999/300000"]);
    expect(() => new YouTubeAdapter({ dailyQuota: 1, chunkSize: 1000 })).toThrow(/256 KiB/);
  });
});

describe("YouTube content rules", () => {
  it("validates title, privacy, kids declaration and Shorts shape", () => {
    expect(validateYouTubeOptions({ ...opts, privacyStatus: "public", format: "short" } as never, { width: 1080, height: 1920, durationMs: 20_000 })).toEqual([]);
    expect(validateYouTubeOptions({ title: "a".repeat(101), privacyStatus: "public", madeForKids: false, format: "video" })).toContain("YouTube title must be 100 characters or fewer");
    expect(validateYouTubeOptions({ title: "x <b>", privacyStatus: "public" } as never).join(" ")).toMatch(/cannot contain < or >.*made for kids/);
    expect(validateYouTubeOptions({ ...opts, format: "short" } as never, { width: 1920, height: 1080, durationMs: 200_000 })).toEqual(["Shorts must be 3 minutes or shorter", "Shorts must be vertical or square"]);
  });
  it("builds a plain-text description with link and hashtags, adding #Shorts for Shorts", () => {
    expect(youtubeDescription("Cash flow <matters>", ["Finance"], "https://x.co/b", { format: "short" })).toBe("Cash flow matters\n\nhttps://x.co/b\n\n#Finance #Shorts");
  });
});

describe("YouTube adapter (SIMULATED API)", () => {
  it("uploads via a resumable session, sets the thumbnail, reads the video back and counts quota", async () => {
    const t = standard();
    await google(t.h);
    const thumb = path.join(dir, "t.png");
    fs.writeFileSync(thumb, "png");
    const r = await new YouTubeAdapter({ dailyQuota: 10000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "desc", platformOptions: opts, files: { main: file, thumbnail: { ...file, path: thumb, mime: "image/png", kind: "rendered_image" } } });
    expect(r).toMatchObject({ providerPostId: "VID123", readbackVerified: true, permalink: "https://www.youtube.com/shorts/VID123", warnings: [] });
    expect(t.calls).toEqual(["POST /upload/youtube/v3/videos", "PUT /session/1 bytes 0-299999/300000", "POST /upload/youtube/v3/thumbnails/set", "GET /youtube/v3/videos"]);
    expect((await q1<{ units: number }>(`SELECT units FROM api_quota_usage`))!.units).toBe(1651);
  });
  it("a lost final response is resolved by asking the session: completed upload = success", async () => {
    const t = standard({ dropFinal: true, statusAfterDrop: 201 });
    await google(t.h);
    const r = await new YouTubeAdapter({ dailyQuota: 10000, timeoutMs: 2000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "d", platformOptions: { ...opts, format: "video" }, files: { main: file } });
    expect(r.providerPostId).toBe("VID123");
    expect(t.calls).toContain("PUT /session/1 bytes */300000");
  });
  it("a lost final response with an incomplete session resumes the upload (no duplicate video)", async () => {
    const t = standard({ dropFinal: true, statusAfterDrop: 308 });
    await google(t.h);
    const r = await new YouTubeAdapter({ dailyQuota: 10000, timeoutMs: 2000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "d", platformOptions: opts, files: { main: file } });
    expect(r.providerPostId).toBe("VID123");
    expect(t.calls.filter((c) => c.startsWith("PUT /session/1 bytes 100000-"))).toHaveLength(1);
  });
  it("reports a thumbnail refusal and forced-private video as warnings, not failures", async () => {
    await google(standard({ thumb: 403, privacy: "private" }).h);
    const thumb = path.join(dir, "t2.png");
    fs.writeFileSync(thumb, "png");
    const r = await new YouTubeAdapter({ dailyQuota: 10000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "d", platformOptions: opts, files: { main: file, thumbnail: { ...file, path: thumb, mime: "image/png" } } });
    expect(r.warnings!.join(" ")).toMatch(/thumbnail not applied.*verified channel.*set the video to "private"/s);
  });
  it("classifies quota, auth and validation errors; refuses when the local quota is exhausted", async () => {
    await google((_req, _b, res) => res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } })));
    await expect(new YouTubeAdapter({ dailyQuota: 10000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "d", platformOptions: opts, files: { main: file } })).rejects.toMatchObject({ kind: "rate_limited" });
    await expect(new YouTubeAdapter({ dailyQuota: 100 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "d", platformOptions: opts, files: { main: file } })).rejects.toMatchObject({ kind: "rate_limited" });
    await expect(new YouTubeAdapter({ dailyQuota: 10000 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "d", platformOptions: { ...opts, title: "" }, files: { main: file } })).rejects.toMatchObject({ kind: "validation" });
  });
  it("reads statistics and retention metrics", async () => {
    await google((req, _b, res) => {
      if (req.url!.startsWith("/youtube/v3/videos?part=statistics")) return res.writeHead(200).end(JSON.stringify({ items: [{ statistics: { viewCount: "1500", likeCount: "90", commentCount: "12" }, snippet: { publishedAt: "2026-12-10T09:00:00Z" } }] }));
      if (req.url!.startsWith("/v2/reports?")) {
        const u = new URL(req.url!, "http://x");
        expect(u.searchParams.get("filters")).toBe("video==VID123");
        expect(u.searchParams.get("ids")).toBe("channel==MINE");
        return res.writeHead(200).end(JSON.stringify({ columnHeaders: [{ name: "views" }, { name: "shares" }, { name: "averageViewDuration" }, { name: "averageViewPercentage" }, { name: "estimatedMinutesWatched" }], rows: [[1500, 7, 14, 61.5, 350]] }));
      }
      res.writeHead(404).end();
    });
    const m = await new YouTubeAdapter({ dailyQuota: 10000 }).fetchPostMetrics(auth, "VID123");
    expect(m).toMatchObject({ views: 1500, reactions: 90, comments: 12, reshares: 7, avgViewDurationS: 14, avgViewPct: 61.5, watchMinutes: 350, impressions: null });
  });
});

describe("YouTube through the real publish pipeline (SIMULATED API)", () => {
  it("publishes an approved Short, records read-back evidence and refuses options for other platforms", async () => {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=25", "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join(dir, "short.mp4")]);
    const asset = await ingestUpload(ws, owner, { name: "short.mp4", data: fs.readFileSync(path.join(dir, "short.mp4")) }, true);
    await q(`UPDATE assets SET validation_status='VALID' WHERE id=$1`, [asset.id]); // compliant H.264; skip worker normalization step
    const yt = await seedConnection(ws, { provider: "youtube", scopes: ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/yt-analytics.readonly"], sub: "UCabcdefghij123456" });
    await q(`UPDATE social_connections SET author_urn='youtube:channel:UCabcdefghij123456' WHERE id=$1`, [yt]);
    await expect(validatePlatformOptions(ws, auth.connectionId, null, { title: "x" })).rejects.toMatchObject({ code: "PLATFORM_OPTIONS_UNSUPPORTED" });
    const po = await validatePlatformOptions(ws, yt, asset.id, opts);
    const sizeCheck = standard();
    const h: H = (req, b, res) => {
      if (req.url === "/session/1" && !req.headers["content-range"]?.startsWith("bytes */")) return res.writeHead(201).end(JSON.stringify({ id: "VID777" }));
      if (req.url!.startsWith("/upload/youtube/v3/videos")) return res.writeHead(200, { location: `http://${req.headers.host}/session/1` }).end();
      if (req.url!.startsWith("/youtube/v3/videos")) return res.writeHead(200).end(JSON.stringify({ items: [{ snippet: { channelId: "UCabcdefghij123456" }, status: { privacyStatus: "public" } }] }));
      sizeCheck.h(req, b, res);
    };
    await google(h);
    process.env.ALLOW_LIVE_PUBLISH = "true";
    resetEnvCache();
    try {
      const { postId, revisionId } = await tx(async (c) => {
        const { post, revision } = await createPost(c, { workspaceId: ws, connectionId: yt, productId: null, userId: owner, actor: "test",
          revision: { caption: "Why mixing accounts hides your margin.", hashtags: ["Finance"], mediaAssetId: asset.id, destinationUrl: null, source: "manual", platformOptions: po } });
        await approvePost(c, ws, post.id, `user:${owner}`);
        await schedulePost(c, ws, post.id, new Date(), "test");
        return { postId: post.id, revisionId: revision.id };
      });
      const r = await publishPost({ postId, revisionId });
      expect(r).toMatchObject({ outcome: "accepted", providerPostId: "VID777" });
      expect((await postStatus(postId)).status).toBe("PROVIDER_ACCEPTED");
      expect(await q1(`SELECT evidence_level, permalink FROM publications WHERE post_id=$1`, [postId])).toEqual({ evidence_level: "READBACK_VERIFIED", permalink: "https://www.youtube.com/shorts/VID777" });
      // Approved platform options are immutable.
      await expect(q(`UPDATE post_revisions SET platform_options='{}' WHERE id=$1`, [revisionId])).rejects.toThrow(/immutable/);
    } finally {
      process.env.ALLOW_LIVE_PUBLISH = "false";
      resetEnvCache();
    }
  }, 60000);
});
