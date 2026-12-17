import { createHash, randomBytes } from "node:crypto";
import { env, linkedinConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { buildAuthorizeUrl, exchangeCode, fetchUserInfo, personUrn, revokeToken, verifyIdToken } from "./linkedin/oauth";

/** Shared OAuth contract for every platform. Identity is always fetched from the platform, never guessed. */
export type OAuthTokens = { accessToken: string; expiresIn: number; refreshToken?: string; refreshExpiresIn?: number; scope?: string };
export type OAuthIdentity = { sub: string; name?: string; picture?: string; handle?: string; authorUrn: string; tokens: OAuthTokens; scopes: string[] };
export type OAuthPlatform = "linkedin" | "youtube" | "instagram" | "google_ads";

export interface OAuthProvider {
  id: OAuthPlatform;
  label: string;
  publishScope: string;
  usesPkce: boolean;
  configured(): boolean;
  missingConfig(): string[];
  redirectUri(): string;
  authorizeUrl(p: { state: string; nonce: string; codeChallenge?: string }): string;
  identify(code: string, ctx: { nonce: string; codeVerifier?: string }): Promise<OAuthIdentity>;
  refresh?(refreshToken: string): Promise<OAuthTokens>;
  revoke?(token: string): Promise<boolean>;
}

export function pkcePair() {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

const nonProdOverride = (name: string) => (env().NODE_ENV !== "production" ? process.env[name] || undefined : undefined);

// ---- LinkedIn (wraps the existing, tested OIDC flow) -------------------------------------------
const linkedin: OAuthProvider = {
  id: "linkedin", label: "LinkedIn", publishScope: "w_member_social", usesPkce: false,
  configured: linkedinConfigured,
  missingConfig: () => { const e = env(); return [!e.LINKEDIN_CLIENT_ID && "LINKEDIN_CLIENT_ID", !e.LINKEDIN_CLIENT_SECRET && "LINKEDIN_CLIENT_SECRET", !e.LINKEDIN_REDIRECT_URI && "LINKEDIN_REDIRECT_URI", !e.LINKEDIN_API_VERSION && "LINKEDIN_API_VERSION"].filter(Boolean) as string[]; },
  redirectUri: () => env().LINKEDIN_REDIRECT_URI,
  authorizeUrl: ({ state, nonce }) => buildAuthorizeUrl(state, nonce),
  async identify(code, { nonce }) {
    const t = await exchangeCode(code);
    if (!t.id_token) throw new AppError("OIDC_REQUIRED", "LinkedIn did not return an OpenID identity. Enable 'Sign In with LinkedIn using OpenID Connect' for the app.", 400);
    const id = await verifyIdToken(t.id_token, nonce);
    const info = await fetchUserInfo(t.access_token);
    if (info.sub !== id.sub) throw new AppError("OIDC_SUBJECT_MISMATCH", "LinkedIn identity mismatch between id_token and userinfo", 400);
    return { sub: id.sub, name: info.name ?? id.name, picture: info.picture ?? id.picture, authorUrn: personUrn(id.sub), scopes: (t.scope ?? "").split(/[ ,]+/).filter(Boolean),
      tokens: { accessToken: t.access_token, expiresIn: t.expires_in, refreshToken: t.refresh_token, refreshExpiresIn: t.refresh_token_expires_in, scope: t.scope } };
  },
  revoke: revokeToken,
};

// ---- YouTube (Google OAuth 2.0; endpoints from Google's OpenID configuration and API discovery docs) ----
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];
export const youtubeApiBase = () => nonProdOverride("YOUTUBE_API_BASE_OVERRIDE") ?? "https://youtube.googleapis.com";
export const youtubeUploadBase = () => nonProdOverride("YOUTUBE_UPLOAD_BASE_OVERRIDE") ?? "https://www.googleapis.com";
export const youtubeAnalyticsBase = () => nonProdOverride("YOUTUBE_ANALYTICS_BASE_OVERRIDE") ?? "https://youtubeanalytics.googleapis.com";
const googleTokenUrl = () => nonProdOverride("GOOGLE_TOKEN_URL_OVERRIDE") ?? GOOGLE_TOKEN_URL;

async function googleToken(form: Record<string, string>): Promise<OAuthTokens> {
  const res = await fetch(googleTokenUrl(), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20000) });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; error?: string };
  if (!res.ok || !j.access_token) {
    if (j.error === "invalid_grant") throw new AppError("REAUTH_REQUIRED", "Google rejected the stored authorization (revoked or expired). Reconnect YouTube.", 401);
    throw new AppError("OAUTH_EXCHANGE_FAILED", `Google token request failed (${res.status}${j.error ? `: ${j.error}` : ""})`, 502);
  }
  return { accessToken: j.access_token, expiresIn: j.expires_in ?? 3600, refreshToken: j.refresh_token, scope: j.scope };
}

const youtube: OAuthProvider = {
  id: "youtube", label: "YouTube", publishScope: YOUTUBE_SCOPES[0]!, usesPkce: true,
  configured: () => { const e = env(); return Boolean(e.YOUTUBE_CLIENT_ID && e.YOUTUBE_CLIENT_SECRET && e.YOUTUBE_REDIRECT_URI); },
  missingConfig: () => { const e = env(); return [!e.YOUTUBE_CLIENT_ID && "YOUTUBE_CLIENT_ID", !e.YOUTUBE_CLIENT_SECRET && "YOUTUBE_CLIENT_SECRET", !e.YOUTUBE_REDIRECT_URI && "YOUTUBE_REDIRECT_URI"].filter(Boolean) as string[]; },
  redirectUri: () => env().YOUTUBE_REDIRECT_URI,
  authorizeUrl({ state, codeChallenge }) {
    const u = new URL(GOOGLE_AUTH_URL);
    const e = env();
    u.search = new URLSearchParams({
      client_id: e.YOUTUBE_CLIENT_ID, redirect_uri: e.YOUTUBE_REDIRECT_URI, response_type: "code", scope: YOUTUBE_SCOPES.join(" "),
      access_type: "offline", prompt: "consent select_account", include_granted_scopes: "true", state,
      code_challenge: codeChallenge!, code_challenge_method: "S256",
    }).toString();
    return u.toString();
  },
  async identify(code, { codeVerifier }) {
    const e = env();
    const tokens = await googleToken({ code, client_id: e.YOUTUBE_CLIENT_ID, client_secret: e.YOUTUBE_CLIENT_SECRET, redirect_uri: e.YOUTUBE_REDIRECT_URI, grant_type: "authorization_code", code_verifier: codeVerifier ?? "" });
    const res = await fetch(`${youtubeApiBase()}/youtube/v3/channels?part=snippet&mine=true`, { headers: { Authorization: `Bearer ${tokens.accessToken}` }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new AppError("YOUTUBE_IDENTITY_FAILED", `YouTube channel lookup failed (${res.status})`, 502);
    const j = (await res.json()) as { items?: { id: string; snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } } }[] };
    const ch = j.items?.[0];
    if (!ch?.id) throw new AppError("YOUTUBE_NO_CHANNEL", "This Google account has no YouTube channel. Create one first, or sign in with the account that owns the channel.", 400);
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(ch.id)) throw new AppError("YOUTUBE_BAD_CHANNEL", "Unexpected YouTube channel ID format", 502);
    return { sub: ch.id, name: ch.snippet?.title, picture: ch.snippet?.thumbnails?.default?.url, handle: ch.snippet?.customUrl, authorUrn: `youtube:channel:${ch.id}`,
      scopes: (tokens.scope ?? "").split(/\s+/).filter(Boolean), tokens };
  },
  refresh(refreshToken) {
    const e = env();
    return googleToken({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: e.YOUTUBE_CLIENT_ID, client_secret: e.YOUTUBE_CLIENT_SECRET });
  },
  async revoke(token) {
    try {
      const r = await fetch(GOOGLE_REVOKE_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(15000) });
      return r.ok;
    } catch {
      return false;
    }
  },
};

// ---- Google Ads (read-only reporting; endpoints from the googleads v22 discovery document) -------------
export const GOOGLE_ADS_VERSION = "v22";
export const googleAdsBase = () => nonProdOverride("GOOGLE_ADS_BASE_OVERRIDE") ?? "https://googleads.googleapis.com";
export function googleAdsHeaders(accessToken: string) {
  const e = env();
  return { Authorization: `Bearer ${accessToken}`, "developer-token": e.GOOGLE_ADS_DEVELOPER_TOKEN, ...(e.GOOGLE_ADS_LOGIN_CUSTOMER_ID ? { "login-customer-id": e.GOOGLE_ADS_LOGIN_CUSTOMER_ID } : {}) };
}

const googleAds: OAuthProvider = {
  id: "google_ads", label: "Google Ads (reporting only)", publishScope: "https://www.googleapis.com/auth/adwords", usesPkce: true,
  configured: () => { const e = env(); return Boolean(e.YOUTUBE_CLIENT_ID && e.YOUTUBE_CLIENT_SECRET && e.GOOGLE_ADS_DEVELOPER_TOKEN && e.GOOGLE_ADS_REDIRECT_URI); },
  missingConfig: () => { const e = env(); return [!e.YOUTUBE_CLIENT_ID && "YOUTUBE_CLIENT_ID", !e.YOUTUBE_CLIENT_SECRET && "YOUTUBE_CLIENT_SECRET", !e.GOOGLE_ADS_DEVELOPER_TOKEN && "GOOGLE_ADS_DEVELOPER_TOKEN", !e.GOOGLE_ADS_REDIRECT_URI && "GOOGLE_ADS_REDIRECT_URI"].filter(Boolean) as string[]; },
  redirectUri: () => env().GOOGLE_ADS_REDIRECT_URI,
  authorizeUrl({ state, codeChallenge }) {
    const e = env();
    const u = new URL(GOOGLE_AUTH_URL);
    u.search = new URLSearchParams({ client_id: e.YOUTUBE_CLIENT_ID, redirect_uri: e.GOOGLE_ADS_REDIRECT_URI, response_type: "code", scope: "https://www.googleapis.com/auth/adwords",
      access_type: "offline", prompt: "consent select_account", state, code_challenge: codeChallenge!, code_challenge_method: "S256" }).toString();
    return u.toString();
  },
  async identify(code, { codeVerifier }) {
    const e = env();
    const tokens = await googleToken({ code, client_id: e.YOUTUBE_CLIENT_ID, client_secret: e.YOUTUBE_CLIENT_SECRET, redirect_uri: e.GOOGLE_ADS_REDIRECT_URI, grant_type: "authorization_code", code_verifier: codeVerifier ?? "" });
    const res = await fetch(`${googleAdsBase()}/${GOOGLE_ADS_VERSION}/customers:listAccessibleCustomers`, { headers: googleAdsHeaders(tokens.accessToken), signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new AppError("GOOGLE_ADS_IDENTITY_FAILED", `Google Ads account lookup failed (${res.status}). Check the developer token.`, 502);
    const j = (await res.json()) as { resourceNames?: string[] };
    const ids = (j.resourceNames ?? []).map((r) => r.replace("customers/", "")).filter((x) => /^\d{10}$/.test(x));
    if (!ids.length) throw new AppError("GOOGLE_ADS_NO_ACCOUNT", "This Google account has no accessible Google Ads accounts", 400);
    const id = ids[0]!;
    return { sub: id, name: `Google Ads ${id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")}`, authorUrn: `google_ads:customer:${id}`, scopes: (tokens.scope ?? "").split(/\s+/).filter(Boolean), tokens };
  },
  refresh: (refreshToken) => { const e = env(); return googleToken({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: e.YOUTUBE_CLIENT_ID, client_secret: e.YOUTUBE_CLIENT_SECRET }); },
  revoke: (t) => youtube.revoke!(t),
};

const registry: Partial<Record<OAuthPlatform, OAuthProvider>> = { linkedin, youtube, google_ads: googleAds };

/** Test hook. */
export function setOAuthProvider(p: OAuthProvider) {
  registry[p.id] = p;
}

export function oauthProvider(id: string): OAuthProvider {
  const p = registry[id as OAuthPlatform];
  if (!p) throw new AppError("UNKNOWN_PLATFORM", `Platform ${id} is not available`, 404);
  return p;
}

export function oauthPlatforms(): OAuthProvider[] {
  return Object.values(registry) as OAuthProvider[];
}

/** Permission required to publish, per provider (the mock mirrors LinkedIn). */
export function publishScopeFor(provider: string): string {
  return provider === "mock" ? "w_member_social" : oauthProvider(provider).publishScope;
}
