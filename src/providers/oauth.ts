import { createHash, randomBytes } from "node:crypto";
import { env, linkedinConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { buildAuthorizeUrl, exchangeCode, fetchUserInfo, personUrn, revokeToken, verifyIdToken } from "./linkedin/oauth";

/** Shared OAuth contract for every platform. Identity is always fetched from the platform, never guessed. */
export type OAuthTokens = { accessToken: string; expiresIn: number; refreshToken?: string; refreshExpiresIn?: number; scope?: string };
export type OAuthIdentity = { sub: string; name?: string; picture?: string; handle?: string; authorUrn: string; tokens: OAuthTokens; scopes: string[];
  /** Several accounts behind one login (e.g. Facebook Pages): the owner chooses one. */
  choices?: OAuthIdentity[] };
export type OAuthPlatform = "linkedin" | "youtube" | "instagram" | "facebook" | "tiktok" | "google_ads";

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
  /** Refresh this long before expiry (default 5 minutes). Instagram long-lived tokens are refreshed days ahead. */
  refreshWindowSec?: number;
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

// ---- Instagram (Instagram API with Instagram Login; Meta "Business Login for Instagram" docs) -----------
// Authorize: www.instagram.com/oauth/authorize · code exchange: POST api.instagram.com/oauth/access_token
// (short-lived, 1h) · long-lived: GET graph.instagram.com/access_token?grant_type=ig_exchange_token (60 days)
// · refresh: GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token (token >= 24h old, unexpired).
export const INSTAGRAM_SCOPES = ["instagram_business_basic", "instagram_business_content_publish", "instagram_business_manage_comments", "instagram_business_manage_insights"];
export const INSTAGRAM_DEFAULT_VERSION = "v27.0";
export const instagramGraphBase = () => nonProdOverride("INSTAGRAM_API_BASE_OVERRIDE") ?? "https://graph.instagram.com";
const instagramOAuthBase = () => nonProdOverride("INSTAGRAM_OAUTH_BASE_OVERRIDE") ?? "https://api.instagram.com";
export const instagramVersion = () => env().INSTAGRAM_GRAPH_VERSION || INSTAGRAM_DEFAULT_VERSION;

type MetaError = { error?: { message?: string; type?: string; code?: number; error_subcode?: number } | string; error_type?: string; error_message?: string; code?: number };
function metaErr(j: MetaError) {
  if (typeof j.error === "object" && j.error) return { code: j.error.code, type: j.error.type, message: j.error.message ?? "" };
  return { code: j.code, type: j.error_type, message: j.error_message ?? (typeof j.error === "string" ? j.error : "") };
}

async function instagramJson(url: string, init: RequestInit, what: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new AppError("OAUTH_EXCHANGE_FAILED", `Instagram ${what} failed (network: ${(e as Error).name})`, 502);
  }
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const e = metaErr(j as MetaError);
    if (e.code === 190 || /OAuthException/.test(e.type ?? "") && res.status === 400 && /expired|invalid|session/i.test(e.message))
      throw new AppError("REAUTH_REQUIRED", "Instagram rejected the stored authorization (expired or revoked). Reconnect Instagram.", 401);
    throw new AppError("OAUTH_EXCHANGE_FAILED", `Instagram ${what} failed (${res.status}${e.message ? `: ${e.message.slice(0, 160)}` : ""})`, 502);
  }
  return j;
}

const instagram: OAuthProvider = {
  id: "instagram", label: "Instagram", publishScope: "instagram_business_content_publish", usesPkce: false, refreshWindowSec: 7 * 86400,
  configured: () => { const e = env(); return Boolean(e.INSTAGRAM_APP_ID && e.INSTAGRAM_APP_SECRET && e.INSTAGRAM_REDIRECT_URI); },
  missingConfig: () => { const e = env(); return [!e.INSTAGRAM_APP_ID && "INSTAGRAM_APP_ID", !e.INSTAGRAM_APP_SECRET && "INSTAGRAM_APP_SECRET", !e.INSTAGRAM_REDIRECT_URI && "INSTAGRAM_REDIRECT_URI"].filter(Boolean) as string[]; },
  redirectUri: () => env().INSTAGRAM_REDIRECT_URI,
  authorizeUrl({ state }) {
    const e = env();
    const u = new URL("https://www.instagram.com/oauth/authorize");
    u.search = new URLSearchParams({ client_id: e.INSTAGRAM_APP_ID, redirect_uri: e.INSTAGRAM_REDIRECT_URI, response_type: "code", scope: INSTAGRAM_SCOPES.join(","), state }).toString();
    return u.toString();
  },
  async identify(code) {
    const e = env();
    // Instagram appends "#_" to the code in the redirect; strip it as the docs instruct.
    const form = new URLSearchParams({ client_id: e.INSTAGRAM_APP_ID, client_secret: e.INSTAGRAM_APP_SECRET, grant_type: "authorization_code", redirect_uri: e.INSTAGRAM_REDIRECT_URI, code: code.replace(/#_$/, "") });
    const short = await instagramJson(`${instagramOAuthBase()}/oauth/access_token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form }, "code exchange");
    const first = (Array.isArray(short.data) ? short.data[0] : short) as { access_token?: string; user_id?: string | number; permissions?: string | string[] } | undefined;
    if (!first?.access_token) throw new AppError("OAUTH_EXCHANGE_FAILED", "Instagram returned no access token", 502);
    const perms = Array.isArray(first.permissions) ? first.permissions : String(first.permissions ?? "").split(/[ ,]+/).filter(Boolean);
    const long = await instagramJson(`${instagramGraphBase()}/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: e.INSTAGRAM_APP_SECRET, access_token: first.access_token })}`, {}, "long-lived token exchange");
    const token = String(long.access_token ?? "");
    if (!token) throw new AppError("OAUTH_EXCHANGE_FAILED", "Instagram returned no long-lived token", 502);
    const me = await instagramJson(`${instagramGraphBase()}/${instagramVersion()}/me?${new URLSearchParams({ fields: "user_id,username,profile_picture_url", access_token: token })}`, {}, "account lookup");
    const igId = String(me.user_id ?? me.id ?? "");
    if (!/^\d{5,25}$/.test(igId)) throw new AppError("INSTAGRAM_BAD_ACCOUNT", "Instagram returned an unexpected account ID", 502);
    const username = typeof me.username === "string" ? me.username : undefined;
    const expiresIn = Number(long.expires_in) || 5184000;
    return { sub: igId, name: username ? `@${username}` : `Instagram ${igId}`, handle: username, picture: typeof me.profile_picture_url === "string" ? me.profile_picture_url : undefined,
      authorUrn: `instagram:user:${igId}`, scopes: perms,
      // The long-lived token refreshes itself: store it as the refresh credential too.
      tokens: { accessToken: token, expiresIn, refreshToken: token, scope: perms.join(",") } };
  },
  async refresh(token) {
    const j = await instagramJson(`${instagramGraphBase()}/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: token })}`, {}, "token refresh");
    const t = String(j.access_token ?? "");
    if (!t) throw new AppError("OAUTH_EXCHANGE_FAILED", "Instagram returned no refreshed token", 502);
    return { accessToken: t, expiresIn: Number(j.expires_in) || 5184000, refreshToken: t };
  },
};

// ---- Facebook Pages (Facebook Login; Meta "Manual login flow", "Long-lived tokens" and Pages API docs) -------
// dialog: www.facebook.com/{v}/dialog/oauth · code → GET graph.facebook.com/{v}/oauth/access_token · long-lived user
// token: grant_type=fb_exchange_token (~60 days) · Pages: GET /me/accounts (Page tokens derived from a long-lived user
// token have no expiration date). Each Page is a separate connection; with several Pages the owner chooses one.
export const FACEBOOK_SCOPES = ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights"];
export const FACEBOOK_DEFAULT_VERSION = "v27.0";
export const facebookGraphBase = () => nonProdOverride("FACEBOOK_API_BASE_OVERRIDE") ?? "https://graph.facebook.com";
export const facebookVideoBase = () => nonProdOverride("FACEBOOK_API_BASE_OVERRIDE") ?? "https://graph-video.facebook.com";
export const facebookVersion = () => env().FACEBOOK_GRAPH_VERSION || FACEBOOK_DEFAULT_VERSION;
const PAGE_TOKEN_SECONDS = 10 * 365 * 86400; // "no expiration date": recorded as 10 years; invalidation is detected by API errors

async function fbJson(url: string, what: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: "error" });
  } catch (e) {
    throw new AppError("OAUTH_EXCHANGE_FAILED", `Facebook ${what} failed (network: ${(e as Error).name})`, 502);
  }
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const e = (j.error ?? {}) as { message?: string; code?: number };
    if (e.code === 190) throw new AppError("REAUTH_REQUIRED", "Facebook rejected the authorization (expired or revoked). Reconnect Facebook.", 401);
    throw new AppError("OAUTH_EXCHANGE_FAILED", `Facebook ${what} failed (${res.status}${e.message ? `: ${e.message.slice(0, 160)}` : ""})`, 502);
  }
  return j;
}

const facebook: OAuthProvider = {
  id: "facebook", label: "Facebook Page", publishScope: "pages_manage_posts", usesPkce: false,
  configured: () => { const e = env(); return Boolean(e.FACEBOOK_APP_ID && e.FACEBOOK_APP_SECRET && e.FACEBOOK_REDIRECT_URI); },
  missingConfig: () => { const e = env(); return [!e.FACEBOOK_APP_ID && "FACEBOOK_APP_ID", !e.FACEBOOK_APP_SECRET && "FACEBOOK_APP_SECRET", !e.FACEBOOK_REDIRECT_URI && "FACEBOOK_REDIRECT_URI"].filter(Boolean) as string[]; },
  redirectUri: () => env().FACEBOOK_REDIRECT_URI,
  authorizeUrl({ state }) {
    const e = env();
    const u = new URL(`https://www.facebook.com/${facebookVersion()}/dialog/oauth`);
    u.search = new URLSearchParams({ client_id: e.FACEBOOK_APP_ID, redirect_uri: e.FACEBOOK_REDIRECT_URI, state, response_type: "code", scope: FACEBOOK_SCOPES.join(",") }).toString();
    return u.toString();
  },
  async identify(code) {
    const e = env();
    const g = `${facebookGraphBase()}/${facebookVersion()}`;
    const short = await fbJson(`${g}/oauth/access_token?${new URLSearchParams({ client_id: e.FACEBOOK_APP_ID, redirect_uri: e.FACEBOOK_REDIRECT_URI, client_secret: e.FACEBOOK_APP_SECRET, code })}`, "code exchange");
    const long = await fbJson(`${g}/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: e.FACEBOOK_APP_ID, client_secret: e.FACEBOOK_APP_SECRET, fb_exchange_token: String(short.access_token ?? "") })}`, "long-lived token exchange");
    const userToken = String(long.access_token ?? "");
    if (!userToken) throw new AppError("OAUTH_EXCHANGE_FAILED", "Facebook returned no access token", 502);
    const perms = await fbJson(`${g}/me/permissions?${new URLSearchParams({ access_token: userToken })}`, "permission check");
    const granted = ((perms.data ?? []) as { permission: string; status: string }[]).filter((p) => p.status === "granted").map((p) => p.permission);
    const pages = await fbJson(`${g}/me/accounts?${new URLSearchParams({ fields: "id,name,access_token,tasks,picture{url}", limit: "100", access_token: userToken })}`, "Page list");
    const list = ((pages.data ?? []) as { id: string; name: string; access_token?: string; tasks?: string[]; picture?: { data?: { url?: string } } }[])
      .filter((p) => /^\d{5,25}$/.test(p.id) && p.access_token && (p.tasks ?? []).includes("CREATE_CONTENT"));
    if (!list.length) throw new AppError("FACEBOOK_NO_PAGES", "No Facebook Page where you can create content was shared with Torch Growth. Choose at least one Page during login.", 400);
    const choices: OAuthIdentity[] = list.map((p) => ({ sub: p.id, name: p.name, picture: p.picture?.data?.url, authorUrn: `facebook:page:${p.id}`, scopes: granted,
      tokens: { accessToken: p.access_token!, expiresIn: PAGE_TOKEN_SECONDS } }));
    return { ...choices[0]!, choices };
  },
};

// ---- TikTok (Login Kit for Web + OAuth v2; TikTok for Developers "Login Kit for Web", "Get/Refresh/Revoke a User Access Token") --
// authorize: www.tiktok.com/v2/auth/authorize/ · token: POST open.tiktokapis.com/v2/oauth/token/ (access 2 h, refresh 180 days,
// refresh tokens ROTATE: always store the returned one) · revoke: POST /v2/oauth/revoke/ · identity: GET /v2/user/info/.
export const TIKTOK_SCOPES = ["user.info.basic", "video.publish", "video.upload", "video.list"];
export const tiktokApiBase = () => nonProdOverride("TIKTOK_API_BASE_OVERRIDE") ?? "https://open.tiktokapis.com";

async function tiktokToken(form: Record<string, string>): Promise<OAuthTokens & { openId?: string }> {
  let res: Response;
  try {
    res = await fetch(`${tiktokApiBase()}/v2/oauth/token/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20000), redirect: "error" });
  } catch (e) {
    throw new AppError("OAUTH_EXCHANGE_FAILED", `TikTok token request failed (network: ${(e as Error).name})`, 502);
  }
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; refresh_expires_in?: number; open_id?: string; scope?: string; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) {
    if (j.error === "invalid_grant" || /refresh_token/i.test(j.error_description ?? "")) throw new AppError("REAUTH_REQUIRED", "TikTok rejected the stored authorization (expired, revoked or replaced). Reconnect TikTok.", 401);
    throw new AppError("OAUTH_EXCHANGE_FAILED", `TikTok token request failed (${res.status}${j.error ? `: ${j.error}` : ""})`, 502);
  }
  return { accessToken: j.access_token, expiresIn: j.expires_in ?? 7200, refreshToken: j.refresh_token, refreshExpiresIn: j.refresh_expires_in, scope: j.scope, openId: j.open_id };
}

const tiktok: OAuthProvider = {
  id: "tiktok", label: "TikTok", publishScope: "video.publish", usesPkce: false,
  configured: () => { const e = env(); return Boolean(e.TIKTOK_CLIENT_KEY && e.TIKTOK_CLIENT_SECRET && e.TIKTOK_REDIRECT_URI); },
  missingConfig: () => { const e = env(); return [!e.TIKTOK_CLIENT_KEY && "TIKTOK_CLIENT_KEY", !e.TIKTOK_CLIENT_SECRET && "TIKTOK_CLIENT_SECRET", !e.TIKTOK_REDIRECT_URI && "TIKTOK_REDIRECT_URI"].filter(Boolean) as string[]; },
  redirectUri: () => env().TIKTOK_REDIRECT_URI,
  authorizeUrl({ state }) {
    const e = env();
    const u = new URL("https://www.tiktok.com/v2/auth/authorize/");
    u.search = new URLSearchParams({ client_key: e.TIKTOK_CLIENT_KEY, response_type: "code", scope: TIKTOK_SCOPES.join(","), redirect_uri: e.TIKTOK_REDIRECT_URI, state }).toString();
    return u.toString();
  },
  async identify(code) {
    const e = env();
    const t = await tiktokToken({ client_key: e.TIKTOK_CLIENT_KEY, client_secret: e.TIKTOK_CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: e.TIKTOK_REDIRECT_URI });
    const res = await fetch(`${tiktokApiBase()}/v2/user/info/?fields=open_id,avatar_url,display_name`, { headers: { Authorization: `Bearer ${t.accessToken}` }, signal: AbortSignal.timeout(20000), redirect: "error" });
    const j = (await res.json().catch(() => ({}))) as { data?: { user?: { open_id?: string; avatar_url?: string; display_name?: string } }; error?: { code?: string } };
    const user = j.data?.user;
    if (!res.ok || !user?.open_id || (j.error?.code && j.error.code !== "ok")) throw new AppError("TIKTOK_IDENTITY_FAILED", `TikTok user lookup failed (${res.status}${j.error?.code ? `: ${j.error.code}` : ""})`, 502);
    if (t.openId && t.openId !== user.open_id) throw new AppError("TIKTOK_IDENTITY_FAILED", "TikTok identity mismatch between token and user info", 502);
    return { sub: user.open_id, name: user.display_name, picture: user.avatar_url, authorUrn: `tiktok:user:${user.open_id}`, scopes: (t.scope ?? "").split(/[ ,]+/).filter(Boolean), tokens: t };
  },
  refresh(refreshToken) {
    const e = env();
    return tiktokToken({ client_key: e.TIKTOK_CLIENT_KEY, client_secret: e.TIKTOK_CLIENT_SECRET, grant_type: "refresh_token", refresh_token: refreshToken });
  },
  async revoke(token) {
    const e = env();
    try {
      const r = await fetch(`${tiktokApiBase()}/v2/oauth/revoke/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_key: e.TIKTOK_CLIENT_KEY, client_secret: e.TIKTOK_CLIENT_SECRET, token }), signal: AbortSignal.timeout(15000) });
      return r.ok;
    } catch {
      return false;
    }
  },
};

const registry: Partial<Record<OAuthPlatform, OAuthProvider>> = { linkedin, youtube, instagram, facebook, tiktok, google_ads: googleAds };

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
