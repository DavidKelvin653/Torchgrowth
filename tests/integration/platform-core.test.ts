import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { consumeQuota } from "@/lib/quota";
import { signMediaToken, verifyMediaToken } from "@/lib/signed-media";
import { authForDispatch, completeConnect, confirmConnection, startConnect } from "@/domain/connections";
import { encryptSecret } from "@/lib/crypto";
import { fakeLinkedIn, resetDb, seedConnection, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  Object.assign(process.env, { YOUTUBE_CLIENT_ID: "yt-client", YOUTUBE_CLIENT_SECRET: "yt-secret", YOUTUBE_REDIRECT_URI: "http://localhost:3000/api/connections/youtube/callback" });
  resetEnvCache();
});

const ytIdentity = (sub: string) => async (_code: string, ctx: { codeVerifier?: string }) => {
  if (!ctx.codeVerifier || ctx.codeVerifier.length < 43) throw new Error("PKCE verifier missing");
  return { sub, name: "Money Mechanics TV", handle: "@moneymechanics", authorUrn: `youtube:channel:${sub}`, scopes: ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"],
    tokens: { accessToken: "ya29.access", expiresIn: 3599, refreshToken: "1//refresh" } };
};

describe("generic OAuth (YouTube via Google, PKCE)", () => {
  it("authorization URL uses Google's endpoint, offline access, minimal scopes and S256 PKCE; verifier stored encrypted", async () => {
    const url = new URL(await startConnect("youtube", owner, ws));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("scope")!.split(" ").sort()).toEqual(["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/yt-analytics.readonly"]);
    const st = await q1<{ code_verifier_ciphertext: string; provider: string }>(`SELECT code_verifier_ciphertext, provider FROM oauth_states`);
    expect(st!.provider).toBe("youtube");
    expect(st!.code_verifier_ciphertext).toMatch(/^v1\./);
  });
  it("binds the channel and keeps platforms separate (a YouTube state cannot complete a LinkedIn flow)", async () => {
    const state = new URL(await startConnect("youtube", owner, ws)).searchParams.get("state")!;
    await expect(completeConnect("linkedin", owner, { state, code: "c", error: null }, ytIdentity("UC1234567890abcdef") as never)).rejects.toMatchObject({ code: "OAUTH_STATE_INVALID" });
    const state2 = new URL(await startConnect("youtube", owner, ws)).searchParams.get("state")!;
    const r = await completeConnect("youtube", owner, { state: state2, code: "c", error: null }, ytIdentity("UC1234567890abcdef"));
    const c = await q1<{ provider: string; author_urn: string; external_handle: string; refresh_ciphertext: string }>(`SELECT * FROM social_connections WHERE id=$1`, [r.connectionId]);
    expect(c).toMatchObject({ provider: "youtube", author_urn: "youtube:channel:UC1234567890abcdef", external_handle: "@moneymechanics" });
    expect(c!.refresh_ciphertext).not.toContain("1//refresh");
  });
  it("refreshes an expiring Google access token automatically before dispatch", async () => {
    const s = await fakeLinkedIn((_req, b, res) => {
      const f = new URLSearchParams(b.toString());
      if (f.get("grant_type") === "refresh_token" && f.get("refresh_token") === "1//refresh") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "ya29.new", expires_in: 3599 }));
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_grant" }));
    });
    process.env.GOOGLE_TOKEN_URL_OVERRIDE = s.base + "/token";
    resetEnvCache();
    const state = new URL(await startConnect("youtube", owner, ws)).searchParams.get("state")!;
    const { connectionId } = await completeConnect("youtube", owner, { state, code: "c", error: null }, ytIdentity("UC1234567890abcdef"));
    await confirmConnection(owner, ws, connectionId);
    await q(`UPDATE social_connections SET token_expires_at = now() + interval '1 minute' WHERE id=$1`, [connectionId]);
    const a = await authForDispatch(ws, connectionId, "youtube:channel:UC1234567890abcdef");
    expect(a.auth.accessToken).toBe("ya29.new");
    const after = await q1<{ token_expires_at: Date; refresh_ciphertext: string }>(`SELECT token_expires_at, refresh_ciphertext FROM social_connections WHERE id=$1`, [connectionId]);
    expect(after!.token_expires_at.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect(after!.refresh_ciphertext).toBeTruthy(); // kept although Google sent no new refresh token
    // Revoked refresh token → reconnect required, never a silent failure.
    await q(`UPDATE social_connections SET token_expires_at = now(), refresh_ciphertext=$2 WHERE id=$1`, [connectionId, encryptSecret("bad", `social_connection:${connectionId}:refresh`).ciphertext]);
    await expect(authForDispatch(ws, connectionId, "youtube:channel:UC1234567890abcdef")).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
    expect((await q1<{ status: string }>(`SELECT status FROM social_connections WHERE id=$1`, [connectionId]))!.status).toBe("REAUTH_REQUIRED");
    delete process.env.GOOGLE_TOKEN_URL_OVERRIDE;
    await s.close();
  });
  it("refuses to start when the platform app is not configured", async () => {
    process.env.YOUTUBE_CLIENT_ID = "";
    resetEnvCache();
    await expect(startConnect("youtube", owner, ws)).rejects.toMatchObject({ code: "YOUTUBE_NOT_CONFIGURED" });
    await expect(startConnect("threads", owner, ws)).rejects.toMatchObject({ code: "UNKNOWN_PLATFORM" });
  });
});

describe("quota ledger", () => {
  it("never lets usage exceed the daily limit, even concurrently", async () => {
    const conn = await seedConnection(ws);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => consumeQuota("youtube", conn, 1600, 10000)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(6);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "QUOTA_EXHAUSTED" });
    expect((await q1<{ units: number }>(`SELECT units FROM api_quota_usage`))!.units).toBe(9600);
  });
});

describe("signed public media URLs", () => {
  it("verifies, expires and rejects tampering", () => {
    const id = "0b7f0e9c-1234-4abc-8def-0123456789ab";
    const t = signMediaToken(id, 600, Date.now());
    expect(verifyMediaToken(t)).toBe(id);
    expect(verifyMediaToken(t, Date.now() + 601_000)).toBeNull();
    expect(verifyMediaToken(t.replace(id, "1b7f0e9c-1234-4abc-8def-0123456789ab"))).toBeNull();
    expect(verifyMediaToken(t.slice(0, -2) + "xx")).toBeNull();
    const long = signMediaToken(id, 99999, 0);
    expect(Number(long.split(".")[1])).toBeLessThanOrEqual(3600); // TTL capped at 1h
  });
});
