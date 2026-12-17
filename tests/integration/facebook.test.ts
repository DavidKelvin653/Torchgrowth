import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { q, q1, tx } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { authForDispatch, completeAccountChoice, completeConnect, confirmConnection, startConnect } from "@/domain/connections";
import { FacebookAdapter, facebookText } from "@/providers/facebook/adapter";
import { validatePlatformOptions } from "@/domain/platform-content";
import { approvePost, createPost, schedulePost } from "@/domain/posts";
import { publishPost } from "@/domain/publish";
import { collectMetrics } from "@/domain/analytics";
import { encryptSecret } from "@/lib/crypto";
import { fakeLinkedIn as fakeServer, postStatus, resetDb, seedImageAsset, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED Graph API on 127.0.0.1. Shapes follow Meta's Pages API (Posts, Get Started), Video API and Facebook Login docs.
// This does not prove live behaviour.
const PAGE = "104000000000001";
const auth = { accessToken: "EAAPAGE", authorUrn: `facebook:page:${PAGE}`, connectionId: "" };
const img = { assetId: "11111111-1111-4111-8111-111111111111", path: "/dev/null", mime: "image/png", byteSize: 10, kind: "rendered_image", width: 1080, height: 1080, durationMs: null };
const vid = { ...img, assetId: "22222222-2222-4222-8222-222222222222", mime: "video/mp4", kind: "video", durationMs: 20000 };

let owner: string, ws: string, servers: { close: () => Promise<void> }[] = [];
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  Object.assign(process.env, { FACEBOOK_APP_ID: "123456", FACEBOOK_APP_SECRET: "fb-secret", FACEBOOK_REDIRECT_URI: "http://localhost:3000/api/connections/facebook/callback" });
  resetEnvCache();
});
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
  delete process.env.FACEBOOK_API_BASE_OVERRIDE;
  resetEnvCache();
});
type H = (req: import("node:http").IncomingMessage, body: Buffer, res: import("node:http").ServerResponse) => void;
const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
async function graph(h: H) {
  const s = await fakeServer(h);
  servers.push(s);
  process.env.FACEBOOK_API_BASE_OVERRIDE = s.base;
  resetEnvCache();
  return s;
}

describe("Facebook Login with Page selection (SIMULATED)", () => {
  it("exchanges the code, gets a long-lived token, lists Pages with CREATE_CONTENT and lets the owner choose", async () => {
    const url = new URL(await startConnect("facebook", owner, ws));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(url.searchParams.get("scope")).toBe("pages_show_list,pages_manage_posts,pages_read_engagement,read_insights");
    const calls: string[] = [];
    await graph((req, _b, res) => {
      const u = new URL(req.url!, "http://x");
      calls.push(`${u.pathname}${u.searchParams.get("grant_type") ? `:${u.searchParams.get("grant_type")}` : ""}`);
      if (u.pathname === "/v27.0/oauth/access_token" && u.searchParams.get("code") === "CODE") return json(res, 200, { access_token: "short", token_type: "bearer", expires_in: 3600 });
      if (u.pathname === "/v27.0/oauth/access_token" && u.searchParams.get("grant_type") === "fb_exchange_token") return json(res, 200, { access_token: "long-user", token_type: "bearer", expires_in: 5183944 });
      if (u.pathname === "/v27.0/me/permissions") return json(res, 200, { data: [{ permission: "pages_manage_posts", status: "granted" }, { permission: "read_insights", status: "declined" }, { permission: "pages_show_list", status: "granted" }] });
      if (u.pathname === "/v27.0/me/accounts") return json(res, 200, { data: [
        { id: PAGE, name: "Money Mechanics", access_token: "EAAPAGE", tasks: ["CREATE_CONTENT", "ANALYZE"], picture: { data: { url: "https://x/p.png" } } },
        { id: "104000000000002", name: "Side Project", access_token: "EAAPAGE2", tasks: ["CREATE_CONTENT"] },
        { id: "104000000000003", name: "Read-only Page", access_token: "EAAPAGE3", tasks: ["ANALYZE"] },
      ] });
      json(res, 404, {});
    });
    const r = await completeConnect("facebook", owner, { state: url.searchParams.get("state"), code: "CODE", error: null });
    expect(r.outcome).toBe("select_account");
    expect(calls).toEqual(["/v27.0/oauth/access_token", "/v27.0/oauth/access_token:fb_exchange_token", "/v27.0/me/permissions", "/v27.0/me/accounts"]);
    const stored = await q1<{ choices_ciphertext: string; labels: unknown }>(`SELECT choices_ciphertext, labels FROM oauth_account_choices WHERE id=$1`, [r.choiceId]);
    expect(stored!.choices_ciphertext).not.toContain("EAAPAGE");
    expect(stored!.labels).toEqual([{ sub: PAGE, name: "Money Mechanics", picture: "https://x/p.png" }, { sub: "104000000000002", name: "Side Project", picture: null }]); // read-only Page excluded
    const other = await seedOwner("intruder@example.test");
    await expect(completeAccountChoice(other, r.choiceId!, PAGE)).rejects.toMatchObject({ code: "CHOICE_INVALID" });
    await expect(completeAccountChoice(owner, r.choiceId!, "999")).rejects.toMatchObject({ code: "CHOICE_INVALID" });
    // The failed attempt above consumed the choice: selections are single-use.
    await expect(completeAccountChoice(owner, r.choiceId!, PAGE)).rejects.toMatchObject({ code: "CHOICE_INVALID" });
    const url2 = new URL(await startConnect("facebook", owner, ws));
    const r2 = await completeConnect("facebook", owner, { state: url2.searchParams.get("state"), code: "CODE", error: null });
    const done = await completeAccountChoice(owner, r2.choiceId!, PAGE);
    expect(done.outcome).toBe("pending_confirmation");
    const c = await q1<{ provider: string; author_urn: string; display_name: string; scopes: string[]; token_expires_at: Date }>(`SELECT * FROM social_connections WHERE id=$1`, [done.connectionId]);
    expect(c).toMatchObject({ provider: "facebook", author_urn: `facebook:page:${PAGE}`, display_name: "Money Mechanics", scopes: ["pages_manage_posts", "pages_show_list"] });
    expect(c!.token_expires_at.getTime()).toBeGreaterThan(Date.now() + 365 * 86400_000); // Page tokens do not expire
    await confirmConnection(owner, ws, done.connectionId);
    expect((await authForDispatch(ws, done.connectionId, `facebook:page:${PAGE}`)).auth.accessToken).toBe("EAAPAGE");
  });
  it("refuses logins that share no Page where the user can create content", async () => {
    const url = new URL(await startConnect("facebook", owner, ws));
    await graph((req, _b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname.endsWith("/oauth/access_token")) return json(res, 200, { access_token: "t", expires_in: 3600 });
      if (u.pathname.endsWith("/me/permissions")) return json(res, 200, { data: [] });
      if (u.pathname.endsWith("/me/accounts")) return json(res, 200, { data: [{ id: PAGE, name: "x", access_token: "a", tasks: ["ANALYZE"] }] });
      json(res, 404, {});
    });
    await expect(completeConnect("facebook", owner, { state: url.searchParams.get("state"), code: "C", error: null })).rejects.toMatchObject({ code: "FACEBOOK_NO_PAGES" });
  });
});

describe("Facebook adapter (SIMULATED Graph API)", () => {
  it("text → /feed, photo → /photos (signed URL), video → graph-video /videos (file_url), each read back", async () => {
    const bodies: Record<string, Record<string, string>> = {};
    await graph((req, b, res) => {
      const u = new URL(req.url!, "http://x");
      expect(req.headers.authorization).toBe("Bearer EAAPAGE");
      if (req.method === "POST") bodies[u.pathname] = Object.fromEntries(new URLSearchParams(b.toString()));
      if (u.pathname === `/v27.0/${PAGE}/feed`) return json(res, 200, { id: `${PAGE}_1` });
      if (u.pathname === `/v27.0/${PAGE}/photos`) return json(res, 200, { id: "photo1", post_id: `${PAGE}_2` });
      if (u.pathname === `/v27.0/${PAGE}/videos`) return json(res, 200, { id: "7001" });
      if (u.pathname.startsWith("/v27.0/")) return json(res, 200, { id: u.pathname.split("/")[2], permalink_url: `https://www.facebook.com/${u.pathname.split("/")[2]}` });
      json(res, 404, {});
    });
    const a = new FacebookAdapter();
    expect(await a.publish({ auth, revisionId: "r", attemptId: "a", commentary: "Hello Page" })).toMatchObject({ providerPostId: `${PAGE}_1`, readbackVerified: true });
    expect(bodies[`/v27.0/${PAGE}/feed`]).toEqual({ message: "Hello Page" });
    expect(await a.publish({ auth, revisionId: "r", attemptId: "a", commentary: "Photo", files: { main: img } })).toMatchObject({ providerPostId: `${PAGE}_2`, permalink: `https://www.facebook.com/${PAGE}_2` });
    expect(bodies[`/v27.0/${PAGE}/photos`]!.url).toMatch(/\/api\/media\/public\/11111111-1111-4111-8111-111111111111\.\d+\./);
    const v = await a.publish({ auth, revisionId: "r", attemptId: "a", commentary: "Video", platformOptions: { videoTitle: "Cash flow" }, files: { main: vid } });
    expect(v.providerPostId).toBe("7001");
    expect(v.warnings).toEqual([expect.stringMatching(/processing/)]);
    expect(bodies[`/v27.0/${PAGE}/videos`]).toMatchObject({ description: "Video", title: "Cash flow", file_url: expect.stringContaining("22222222-2222-4222-8222-222222222222") });
  });
  it("a lost response to a text post is reconciled from the Page feed; not found stays ambiguous", async () => {
    let feedHasIt = true;
    await graph((req, _b, res) => {
      const u = new URL(req.url!, "http://x");
      if (req.method === "POST") { req.socket.destroy(); return; }
      if (u.pathname === `/v27.0/${PAGE}/feed`) return json(res, 200, { data: feedHasIt ? [{ id: `${PAGE}_9`, message: "Hello Page", created_time: new Date().toISOString() }] : [] });
      json(res, 404, {});
    });
    const a = new FacebookAdapter({ timeoutMs: 2000 });
    expect(await a.publish({ auth, revisionId: "r", attemptId: "a", commentary: "Hello Page" })).toMatchObject({ providerPostId: `${PAGE}_9`, readbackVerified: true });
    feedHasIt = false;
    await expect(a.publish({ auth, revisionId: "r", attemptId: "a", commentary: "Hello Page" })).rejects.toMatchObject({ kind: "ambiguous" });
  });
  it("classifies Graph errors, including Facebook's duplicate-post rejection", async () => {
    for (const [status, code, kind] of [[400, 190, "auth"], [400, 506, "validation"], [400, 368, "permission"], [400, 4, "rate_limited"], [400, 100, "validation"], [500, 1, "ambiguous"]] as const) {
      await graph((_req, _b, res) => json(res, status, { error: { message: "x", code } }));
      await expect(new FacebookAdapter().publish({ auth, revisionId: "r", attemptId: "a", commentary: "x" })).rejects.toMatchObject({ kind });
    }
  });
  it("reads reactions, comments, shares and unique viewers; impressions stay null", async () => {
    await graph((req, _b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname.endsWith("/insights")) return json(res, 200, { data: [{ name: "post_total_media_view_unique", period: "lifetime", values: [{ value: 812 }] }] });
      return json(res, 200, { reactions: { data: [], summary: { total_count: 41 } }, comments: { data: [], summary: { total_count: 6 } }, shares: { count: 3 } });
    });
    expect(await new FacebookAdapter().fetchPostMetrics(auth, `${PAGE}_1`)).toEqual({ impressions: null, membersReached: 812, reactions: 41, comments: 6, reshares: 3, clicks: null });
  });
  it("formats text with link and at most 10 hashtags", () => {
    expect(facebookText("Cash flow first.", ["Finance", "finance", "Small Biz"], "https://x.co/b")).toBe("Cash flow first.\n\nhttps://x.co/b\n\n#Finance #finance #SmallBiz");
  });
});

describe("Facebook through the real pipeline (SIMULATED)", () => {
  it("validates options, publishes an approved image post with read-back evidence and collects metrics", async () => {
    const asset = await seedImageAsset(ws, 1200, 630);
    const fb = (await q1<{ id: string }>(`INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, display_name, status, scopes, token_expires_at, confirmed_at)
       VALUES ($1,'facebook',$2,$3,'Money Mechanics','ACTIVE',$4, now() + interval '3650 days', now()) RETURNING id`, [ws, PAGE, `facebook:page:${PAGE}`, ["pages_manage_posts", "read_insights"]]))!.id;
    const enc = encryptSecret("EAAPAGE", `social_connection:${fb}`);
    await q(`UPDATE social_connections SET token_ciphertext=$2, token_key_version=$3 WHERE id=$1`, [fb, enc.ciphertext, enc.keyVersion]);
    await expect(validatePlatformOptions(ws, fb, null, { videoTitle: "x" })).rejects.toMatchObject({ code: "FACEBOOK_OPTIONS_INVALID" });
    await expect(validatePlatformOptions(ws, fb, asset, { title: "x" })).rejects.toMatchObject({ code: "FACEBOOK_OPTIONS_INVALID" });
    await graph((req, _b, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname === `/v27.0/${PAGE}/photos`) return json(res, 200, { id: "p1", post_id: `${PAGE}_5` });
      if (u.pathname.endsWith("/insights")) return json(res, 200, { data: [{ name: "post_total_media_view_unique", values: [{ value: 90 }] }] });
      if (u.searchParams.get("fields")?.includes("reactions")) return json(res, 200, { reactions: { summary: { total_count: 7 } }, comments: { summary: { total_count: 1 } } });
      return json(res, 200, { id: `${PAGE}_5`, permalink_url: `https://www.facebook.com/${PAGE}_5` });
    });
    process.env.ALLOW_LIVE_PUBLISH = "true";
    resetEnvCache();
    try {
      const { postId, revisionId } = await tx(async (c) => {
        const { post, revision } = await createPost(c, { workspaceId: ws, connectionId: fb, productId: null, userId: owner, actor: "test",
          revision: { caption: "A weekly money routine.", hashtags: [], mediaAssetId: asset, destinationUrl: null, source: "manual", platformOptions: {} } });
        await approvePost(c, ws, post.id, `user:${owner}`);
        await schedulePost(c, ws, post.id, new Date(), "test");
        return { postId: post.id, revisionId: revision.id };
      });
      expect(await publishPost({ postId, revisionId })).toMatchObject({ outcome: "accepted", providerPostId: `${PAGE}_5` });
      expect((await postStatus(postId)).status).toBe("PROVIDER_ACCEPTED");
      expect(await q1(`SELECT evidence_level FROM publications WHERE post_id=$1`, [postId])).toEqual({ evidence_level: "READBACK_VERIFIED" });
      await q(`UPDATE publications SET accepted_at = now() - interval '2 days' WHERE post_id=$1`, [postId]);
      await collectMetrics({ workspaceId: ws });
      expect(await q1(`SELECT members_reached, reactions, comments, reshares FROM post_metrics WHERE post_id=$1`, [postId])).toEqual({ members_reached: 90, reactions: 7, comments: 1, reshares: 0 });
    } finally {
      process.env.ALLOW_LIVE_PUBLISH = "false";
      resetEnvCache();
    }
  }, 60000);
});
