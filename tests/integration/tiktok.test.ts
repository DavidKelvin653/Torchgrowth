import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { q, q1, tx } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { encryptSecret } from "@/lib/crypto";
import { authForDispatch, completeConnect, confirmConnection, startConnect } from "@/domain/connections";
import { TikTokAdapter, chunkPlan, tiktokTitle, validateTikTokOptions } from "@/providers/tiktok/adapter";
import { validatePlatformOptions } from "@/domain/platform-content";
import { approvePost, createPost, schedulePost } from "@/domain/posts";
import { recordManualPublication } from "@/domain/publish";
import { fakeLinkedIn as fakeServer, resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED TikTok API on 127.0.0.1. Shapes follow TikTok for Developers (Content Posting API, Login Kit, OAuth v2,
// Display API Query Videos). This does not prove live behaviour, and says nothing about TikTok's app audit.
const OPEN_ID = "_000abc-open-id";
const auth = { accessToken: "act.tok", authorUrn: `tiktok:user:${OPEN_ID}`, connectionId: "" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tt-"));
const small = path.join(dir, "small.mp4");
fs.writeFileSync(small, Buffer.alloc(1000, 1));
const vid = (p = small, size = 1000) => ({ assetId: "22222222-2222-4222-8222-222222222222", path: p, mime: "video/mp4", byteSize: size, kind: "video", width: 1080, height: 1920, durationMs: 20000 });
const DIRECT = { mode: "direct", privacyLevel: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false, commercial: false, yourBrand: false, brandedContent: false, consent: true } as const;
const noSleep = { pollIntervalMs: 0, sleep: async () => {} };

let owner: string, ws: string, servers: { close: () => Promise<void> }[] = [];
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  Object.assign(process.env, { TIKTOK_CLIENT_KEY: "ck", TIKTOK_CLIENT_SECRET: "cs", TIKTOK_REDIRECT_URI: "http://localhost:3000/api/connections/tiktok/callback" });
  resetEnvCache();
});
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
  delete process.env.TIKTOK_API_BASE_OVERRIDE;
  resetEnvCache();
});
type H = (req: import("node:http").IncomingMessage, body: Buffer, res: import("node:http").ServerResponse) => void;
const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
const ok = (data: unknown) => ({ data, error: { code: "ok", message: "", log_id: "x" } });
async function tiktok(h: H) {
  const s = await fakeServer(h);
  servers.push(s);
  process.env.TIKTOK_API_BASE_OVERRIDE = s.base;
  resetEnvCache();
  return s;
}

/** A Content Posting API that records calls. */
function api(o: { privacy?: string[]; status?: string[]; maxDuration?: number; creatorError?: [number, string]; initError?: [number, string]; publicId?: string } = {}) {
  const calls: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  let polls = 0;
  const h: H = (req, b, res) => {
    const u = new URL(req.url!, "http://x");
    calls.push(`${req.method} ${u.pathname}${req.headers["content-range"] ? ` ${req.headers["content-range"]}` : ""}`);
    if (u.pathname === "/v2/post/publish/creator_info/query/") {
      if (o.creatorError) return json(res, o.creatorError[0], { data: {}, error: { code: o.creatorError[1], message: "nope" } });
      return json(res, 200, ok({ creator_nickname: "Money Mechanics", creator_username: "moneymech", privacy_level_options: o.privacy ?? ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: o.maxDuration ?? 600 }));
    }
    if (u.pathname.endsWith("/video/init/")) {
      bodies.push(JSON.parse(b.toString()));
      if (o.initError) return json(res, o.initError[0], { data: {}, error: { code: o.initError[1], message: "x" } });
      return json(res, 200, ok({ publish_id: "v_pub_file~v2-1.1", upload_url: `http://${req.headers.host}/upload/?upload_id=1` }));
    }
    if (u.pathname === "/upload/") return res.writeHead(201, { "content-range": "bytes 0-999/1000" }).end();
    if (u.pathname === "/v2/post/publish/status/fetch/") {
      const seq = o.status ?? ["PUBLISH_COMPLETE"];
      const st = seq[Math.min(polls++, seq.length - 1)];
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(ok({ status: st, ...(st === "FAILED" ? { fail_reason: "file_format_check_failed" } : {}), uploaded_bytes: 1000 })).replace('"uploaded_bytes"', st === "PUBLISH_COMPLETE" && o.publicId ? `"publicaly_available_post_id":[${o.publicId}],"uploaded_bytes"` : '"uploaded_bytes"'));
    }
    json(res, 404, { error: { code: "not_found" } });
  };
  return { h, calls, bodies };
}

describe("TikTok posting rules (Content Sharing Guidelines)", () => {
  it("requires an explicit privacy choice, disclosure choices, consent, and forbids private branded content", () => {
    const v = { kind: "video", durationMs: 1000 };
    expect(validateTikTokOptions(DIRECT, v)).toEqual([]);
    expect(validateTikTokOptions({ ...DIRECT, privacyLevel: undefined }, v)[0]).toMatch(/no default/);
    expect(validateTikTokOptions({ ...DIRECT, commercial: true }, v)).toContain("Commercial content: choose 'Your brand', 'Branded content', or both");
    expect(validateTikTokOptions({ ...DIRECT, commercial: true, brandedContent: true }, v)).toContain("Branded content visibility cannot be set to private");
    expect(validateTikTokOptions({ ...DIRECT, commercial: true, brandedContent: true, privacyLevel: "PUBLIC_TO_EVERYONE", consent: false }, v)).toEqual(["Agree to TikTok's Branded Content Policy and Music Usage Confirmation"]);
    expect(validateTikTokOptions({ ...DIRECT, mode: "manual", consent: false, privacyLevel: undefined }, v)).toEqual([]);
    expect(validateTikTokOptions(DIRECT, { kind: "image", durationMs: null })).toContain("TikTok posts from Torch Growth need a video");
  });
  it("keeps 64-bit TikTok IDs exact", async () => {
    const { parseLossless } = await import("@/providers/tiktok/adapter");
    expect(parseLossless<{ a: string[]; n: number }>('{"a":[7300000000000000001, 7300000000000000002],"n":5}')).toEqual({ a: ["7300000000000000001", "7300000000000000002"], n: 5 });
  });
  it("plans chunks per the documented rules and builds captions without adding links", () => {
    expect(chunkPlan(4_194_304)).toEqual({ chunkSize: 4_194_304, count: 1 });
    expect(chunkPlan(64 * 1024 * 1024)).toEqual({ chunkSize: 64 * 1024 * 1024, count: 1 });
    expect(chunkPlan(100_000_123)).toEqual({ chunkSize: 10_000_000, count: 10 }); // remainder goes in the last chunk
    expect(tiktokTitle("Pay yourself first.", ["Money", "money tips"])).toBe("Pay yourself first.\n\n#Money #moneytips");
  });
});

describe("TikTok OAuth (SIMULATED)", () => {
  it("authorize URL, code exchange, identity, rotating refresh token", async () => {
    const url = new URL(await startConnect("tiktok", owner, ws));
    expect(url.origin + url.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(url.searchParams.get("client_key")).toBe("ck");
    expect(url.searchParams.get("scope")).toBe("user.info.basic,video.publish,video.upload,video.list");
    let refreshes = 0;
    await tiktok((req, b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname === "/v2/oauth/token/") {
        const f = new URLSearchParams(b.toString());
        if (f.get("grant_type") === "authorization_code") return json(res, 200, { access_token: "act.1", expires_in: 7200, refresh_token: "rft.1", refresh_expires_in: 15552000, open_id: OPEN_ID, scope: "user.info.basic,video.publish,video.list", token_type: "Bearer" });
        if (f.get("grant_type") === "refresh_token" && f.get("refresh_token") === `rft.${refreshes + 1}`) { refreshes++; return json(res, 200, { access_token: `act.${refreshes + 1}`, expires_in: 7200, refresh_token: `rft.${refreshes + 1}`, refresh_expires_in: 15552000, open_id: OPEN_ID }); }
        return json(res, 400, { error: "invalid_grant", error_description: "refresh_token is invalid" });
      }
      if (u.pathname === "/v2/user/info/") return json(res, 200, ok({ user: { open_id: OPEN_ID, display_name: "Money Mechanics", avatar_url: "https://p16/a.jpg" } }));
      json(res, 404, {});
    });
    const r = await completeConnect("tiktok", owner, { state: url.searchParams.get("state"), code: "CODE", error: null });
    const c = await q1<{ author_urn: string; display_name: string; scopes: string[] }>(`SELECT author_urn, display_name, scopes FROM social_connections WHERE id=$1`, [r.connectionId]);
    expect(c).toEqual({ author_urn: `tiktok:user:${OPEN_ID}`, display_name: "Money Mechanics", scopes: ["user.info.basic", "video.publish", "video.list"] });
    await confirmConnection(owner, ws, r.connectionId);
    await q(`UPDATE social_connections SET token_expires_at = now() + interval '1 minute' WHERE id=$1`, [r.connectionId]);
    expect((await authForDispatch(ws, r.connectionId, `tiktok:user:${OPEN_ID}`)).auth.accessToken).toBe("act.2");
    await q(`UPDATE social_connections SET token_expires_at = now() + interval '1 minute' WHERE id=$1`, [r.connectionId]);
    expect((await authForDispatch(ws, r.connectionId, `tiktok:user:${OPEN_ID}`)).auth.accessToken).toBe("act.3"); // used the ROTATED refresh token
  });
});

describe("TikTok adapter (SIMULATED Content Posting API)", () => {
  it("direct post: fresh creator info → init with the chosen settings → upload → status → public link", async () => {
    const t = api({ publicId: "7300000000000000001" });
    await tiktok(t.h);
    const r = await new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "Pay yourself first", platformOptions: DIRECT, files: { main: vid() } });
    expect(r).toMatchObject({ providerPostId: "7300000000000000001", readbackVerified: true, permalink: "https://www.tiktok.com/@moneymech/video/7300000000000000001" });
    expect(t.calls).toEqual(["POST /v2/post/publish/creator_info/query/", "POST /v2/post/publish/video/init/", "PUT /upload/ bytes 0-999/1000", "POST /v2/post/publish/status/fetch/"]);
    expect(t.bodies[0]).toEqual({
      post_info: { title: "Pay yourself first", privacy_level: "SELF_ONLY", disable_comment: false, disable_duet: true, disable_stitch: true, brand_content_toggle: false, brand_organic_toggle: false, is_aigc: false },
      source_info: { source: "FILE_UPLOAD", video_size: 1000, chunk_size: 1000, total_chunk_count: 1 },
    }); // duet forced off because the creator disabled it
  });
  it("inbox draft: no post_info; the owner is told to finish it in TikTok", async () => {
    const t = api({ status: ["SEND_TO_USER_INBOX"] });
    await tiktok(t.h);
    const r = await new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { ...DIRECT, mode: "inbox", privacyLevel: undefined }, files: { main: vid() } });
    expect(t.calls[1]).toBe("POST /v2/post/publish/inbox/video/init/");
    expect(t.bodies[0]).not.toHaveProperty("post_info");
    expect(r.warnings).toEqual([expect.stringMatching(/inbox/)]);
    expect(r.readbackVerified).toBe(false);
  });
  it("refuses before uploading when the creator's options changed, the video is too long, or the creator can't post", async () => {
    const changed = api({ privacy: ["PUBLIC_TO_EVERYONE"] });
    await tiktok(changed.h);
    await expect(new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: DIRECT, files: { main: vid() } })).rejects.toMatchObject({ kind: "validation", message: expect.stringMatching(/privacy options changed/) });
    const short = api({ maxDuration: 10 });
    await tiktok(short.h);
    await expect(new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: DIRECT, files: { main: vid() } })).rejects.toMatchObject({ kind: "validation", message: expect.stringMatching(/up to 10 s/) });
    const capped = api({ creatorError: [403, "spam_risk_too_many_posts"] });
    await tiktok(capped.h);
    await expect(new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: DIRECT, files: { main: vid() } })).rejects.toMatchObject({ kind: "rate_limited" });
    for (const t of [changed, short, capped]) expect(t.calls.some((c) => c.includes("init"))).toBe(false);
  });
  it("classifies documented errors: unaudited client, expired token, scope missing", async () => {
    for (const [status, code, kind] of [[403, "unaudited_client_can_only_post_to_private_accounts", "permission"], [401, "access_token_invalid", "auth"], [401, "scope_not_authorized", "permission"], [403, "privacy_level_option_mismatch", "validation"]] as const) {
      await tiktok(api({ initError: [status, code] }).h);
      await expect(new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: DIRECT, files: { main: vid() } })).rejects.toMatchObject({ kind });
    }
  });
  it("a processing failure after upload is reported, not hidden", async () => {
    await tiktok(api({ status: ["PROCESSING_UPLOAD", "FAILED"] }).h);
    await expect(new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: DIRECT, files: { main: vid() } })).rejects.toMatchObject({ kind: "validation", message: expect.stringMatching(/file_format_check_failed/) });
  });
  it("manual-export posts are never sent by the worker", async () => {
    await expect(new TikTokAdapter(noSleep).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", platformOptions: { ...DIRECT, mode: "manual" }, files: { main: vid() } })).rejects.toMatchObject({ kind: "validation", message: expect.stringMatching(/manual export/) });
  });
  it("reads views, likes, comments and shares via Query Videos (resolving a publish ID first)", async () => {
    await tiktok((req, b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname === "/v2/post/publish/status/fetch/") return res.writeHead(200).end('{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7300000000000000009]},"error":{"code":"ok"}}');
      if (u.pathname === "/v2/video/query/") {
        expect(u.searchParams.get("fields")).toBe("id,view_count,like_count,comment_count,share_count");
        expect(JSON.parse(b.toString())).toEqual({ filters: { video_ids: ["7300000000000000009"] } });
        return res.writeHead(200).end('{"data":{"videos":[{"id":7300000000000000009,"view_count":1500,"like_count":90,"comment_count":7,"share_count":4}]},"error":{"code":"ok"}}');
      }
      json(res, 404, {});
    });
    expect(await new TikTokAdapter().fetchPostMetrics(auth, "v_pub_file~v2-1.1")).toEqual({ impressions: null, membersReached: null, clicks: null, views: 1500, reactions: 90, comments: 7, reshares: 4 });
  });
});

describe("TikTok manual export through the app", () => {
  it("validates options, refuses scheduling, and records the owner's TikTok link as owner-verified evidence", async () => {
    const tt = (await q1<{ id: string }>(`INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, display_name, status, scopes, token_expires_at, confirmed_at)
       VALUES ($1,'tiktok',$2,$3,'Money Mechanics','ACTIVE',$4, now() + interval '2 hours', now()) RETURNING id`, [ws, OPEN_ID, `tiktok:user:${OPEN_ID}`, ["video.publish", "video.list"]]))!.id;
    const enc = encryptSecret("act.tok", `social_connection:${tt}`);
    await q(`UPDATE social_connections SET token_ciphertext=$2, token_key_version=$3 WHERE id=$1`, [tt, enc.ciphertext, enc.keyVersion]);
    const asset = (await q1<{ id: string }>(`INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, byte_size, validation_status, rights_confirmed, width, height, duration_ms)
       VALUES ($1,'video','k1.mp4','v.mp4','x','video/mp4',1000,'VALID',true,1080,1920,15000) RETURNING id`, [ws]))!.id;
    await expect(validatePlatformOptions(ws, tt, asset, { ...DIRECT, privacyLevel: undefined })).rejects.toMatchObject({ code: "TIKTOK_OPTIONS_INVALID" });
    await expect(validatePlatformOptions(ws, tt, asset, { ...DIRECT, extra: 1 })).rejects.toMatchObject({ code: "TIKTOK_OPTIONS_INVALID" });
    const po = await validatePlatformOptions(ws, tt, asset, { ...DIRECT, mode: "manual", privacyLevel: undefined, consent: false });
    const postId = await tx(async (c) => {
      const { post } = await createPost(c, { workspaceId: ws, connectionId: tt, productId: null, userId: owner, actor: "test", revision: { caption: "Pay yourself first", hashtags: [], mediaAssetId: asset, destinationUrl: null, source: "manual", platformOptions: po } });
      await approvePost(c, ws, post.id, `user:${owner}`);
      return post.id;
    });
    await expect(tx((c) => schedulePost(c, ws, postId, new Date(), "test"))).rejects.toMatchObject({ code: "MANUAL_PUBLISHING" });
    await expect(recordManualPublication(ws, postId, owner, "https://evil.example.com/@x/video/1")).rejects.toMatchObject({ code: "BAD_PERMALINK" });
    await recordManualPublication(ws, postId, owner, "https://www.tiktok.com/@moneymech/video/7300000000000000042");
    expect(await q1(`SELECT status FROM posts WHERE id=$1`, [postId])).toEqual({ status: "VERIFIED" });
    expect(await q1(`SELECT evidence_level, provider_post_id, permalink FROM publications WHERE post_id=$1`, [postId])).toEqual({ evidence_level: "OWNER_VERIFIED", provider_post_id: "7300000000000000042", permalink: "https://www.tiktok.com/@moneymech/video/7300000000000000042" });
    await expect(recordManualPublication(ws, postId, owner, "https://www.tiktok.com/@moneymech/video/1")).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});
