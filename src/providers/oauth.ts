import { createHash, createHmac, randomBytes } from "node:crypto";
import { env, linkedinConfigured } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { buildAuthorizeUrl, exchangeCode, fetchUserInfo, personUrn, revokeToken, verifyIdToken } from "./linkedin/oauth";

/** Shared OAuth contract for every platform. Identity is always fetched from the platform, never guessed. */
export type OAuthTokens = { accessToken: string; expiresIn: number; refreshToken?: string; refreshExpiresIn?: number; scope?: string };
export type OAuthIdentity = { sub: string; name?: string; picture?: string; handle?: string; authorUrn: string; tokens: OAuthTokens; scopes: string[];
  /** Several accounts behind one login (e.g. Facebook Pages and Instagram accounts): the owner chooses. */
  choices?: OAuthIdentity[];
  /** Platform this identity belongs to when one login yields several platforms (Meta Unified Login). */
  provider?: OAuthPlatform; kindLabel?: string;
  /** Meta Unified Login metadata (never contains secrets). */
  grantedScopes?: string[]; tokenType?: string | null; tokenExpiresAt?: number | null };
export type OAuthPlatform = "linkedin" | "youtube" | "instagram" | "facebook" | "tiktok" | "google_ads" | "meta_ads";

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
export const YOUTUBE_READ_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  YOUTUBE_READ_SCOPE,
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

/** Meta "appsecret_proof": HMAC-SHA256 of the access token keyed with the app secret (server-side only). */
export function appSecretProof(token: string): string | null {
  const secret = env().FACEBOOK_APP_SECRET;
  return secret ? createHmac("sha256", secret).update(token).digest("hex") : null;
}
/** Appends appsecret_proof for a user/Page/system-user token on a graph.facebook.com URL. */
export function withAppSecretProof(url: string, token: string) {
  const proof = appSecretProof(token);
  if (!proof) return url;
  const u = new URL(url);
  u.searchParams.set("appsecret_proof", proof);
  return u.toString();
}

/** Removes anything token- or secret-like from text that may reach logs or the browser. */
export function redactMeta(text: string) {
  const secret = env().FACEBOOK_APP_SECRET;
  let t = text.replace(/\b(EAA|IGQ|IGA)[A-Za-z0-9_-]{10,}/g, "[redacted]").replace(/\b\d{5,25}\|[A-Za-z0-9_-]{16,}/g, "[redacted]");
  if (secret) t = t.split(secret).join("[redacted]");
  return t;
}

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
    if (e.code === 190) throw new AppError("REAUTH_REQUIRED", "Meta rejected the authorization (expired or revoked). Connect again.", 401);
    if (e.code === 10 || (e.code !== undefined && e.code >= 200 && e.code <= 299)) throw new AppError("META_PERMISSION_MISSING", `Meta refused the ${what}: a required permission was not granted. Connect again and allow it.`, 403);
    throw new AppError("OAUTH_EXCHANGE_FAILED", `Meta ${what} failed (${res.status}${e.message ? `: ${redactMeta(e.message).slice(0, 160)}` : ""})`, 502);
  }
  return j;
}

/** Meta's Instagram permissions differ between Instagram Login and Facebook Login (Unified Login); these are equivalent. */
export const SCOPE_EQUIVALENTS: Record<string, string[]> = {
  instagram_business_basic: ["instagram_basic"],
  instagram_business_content_publish: ["instagram_content_publish"],
  instagram_business_manage_comments: ["instagram_manage_comments"],
  instagram_business_manage_insights: ["instagram_manage_insights"],
};
/** True when `scope` (or a Meta-equivalent permission) was granted. */
export function scopeGranted(scopes: readonly string[], scope: string): boolean {
  return scopes.includes(scope) || (SCOPE_EQUIVALENTS[scope] ?? []).some((s) => scopes.includes(s));
}
/** Every name a permission may be stored under (for SQL `= ANY(scopes)` checks). */
export const scopeAliases = (scope: string) => [scope, ...(SCOPE_EQUIVALENTS[scope] ?? [])];

/** Permissions Torch uses through Meta Unified Login (Facebook Login for Business). The configuration decides what is asked. */
export const META_PAGE_PERMISSIONS = ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights"];
export const META_IG_PERMISSIONS = ["instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_insights"];
export const metaUnifiedLogin = () => Boolean(env().FACEBOOK_CONFIG_ID);

/** Server-side Graph GET. Tokens go in the query only to graph.facebook.com and are never logged or echoed in errors. */
async function graphGet(path: string, params: Record<string, string>, what: string): Promise<Record<string, unknown>> {
  const url = `${facebookGraphBase()}/${facebookVersion()}/${path}?${new URLSearchParams(params)}`;
  // The app token (debug_token) and the code exchange need no proof; every user/Page/system-user call gets one.
  const tok = params.access_token;
  return fbJson(tok && !tok.includes("|") ? withAppSecretProof(url, tok) : url, what);
}

type DebugToken = { app_id?: string; type?: string; is_valid?: boolean; expires_at?: number; data_access_expires_at?: number; scopes?: string[];
  granular_scopes?: { scope: string; target_ids?: string[] }[]; error?: { message?: string } };

/** Inspects a token with the app token (Meta "Debug token" endpoint): validity, owning app, expiry and granted permissions. */
export async function inspectMetaToken(token: string): Promise<DebugToken> {
  const e = env();
  const j = await graphGet("debug_token", { input_token: token, access_token: `${e.FACEBOOK_APP_ID}|${e.FACEBOOK_APP_SECRET}` }, "token check");
  const d = (j.data ?? {}) as DebugToken;
  if (!d.is_valid) throw new AppError("REAUTH_REQUIRED", "Meta reports this authorization as invalid (expired or removed). Connect again.", 401);
  if (String(d.app_id ?? "") !== e.FACEBOOK_APP_ID) throw new AppError("OAUTH_EXCHANGE_FAILED", "Meta returned a token issued to a different app", 502);
  return d;
}

type MetaPage = { id: string; name: string; access_token?: string; tasks?: string[]; picture?: { data?: { url?: string } };
  instagram_business_account?: { id: string; username?: string; name?: string; profile_picture_url?: string } };

/**
 * Account discovery after Unified Login. Pages come from GET /me/accounts (with each Page's token and its linked
 * Instagram professional account, per Meta's "Instagram API with Facebook Login" guide). Instagram accounts granted
 * in the dialog without a reachable Page are looked up directly. Nothing is connected until the owner selects it.
 */
export async function discoverMetaAssets(userToken: string, granted: string[], granular: DebugToken["granular_scopes"] = []): Promise<OAuthIdentity[]> {
  const pages: MetaPage[] = [];
  let after = "";
  for (let i = 0; i < 5; i++) {
    const j = await graphGet("me/accounts", { fields: "id,name,access_token,tasks,picture{url},instagram_business_account{id,username,name,profile_picture_url}", limit: "100", ...(after ? { after } : {}), access_token: userToken }, "Page list");
    pages.push(...((j.data ?? []) as MetaPage[]));
    const next = ((j.paging ?? {}) as { cursors?: { after?: string }; next?: string });
    if (!next.next || !next.cursors?.after) break;
    after = next.cursors.after;
  }
  const out: OAuthIdentity[] = [];
  const pageSeconds = PAGE_TOKEN_SECONDS;
  const canPages = granted.includes("pages_show_list");
  const canIg = granted.includes("instagram_basic");
  for (const p of pages) {
    if (!/^\d{5,25}$/.test(p.id) || !p.access_token) continue;
    const contentOk = !p.tasks || p.tasks.some((t) => t === "CREATE_CONTENT" || t === "MANAGE");
    if (canPages && contentOk)
      out.push({ provider: "facebook", sub: p.id, name: p.name, picture: p.picture?.data?.url, authorUrn: `facebook:page:${p.id}`, kindLabel: "Facebook Page",
        scopes: granted.filter((s) => META_PAGE_PERMISSIONS.includes(s)), tokens: { accessToken: p.access_token, expiresIn: pageSeconds } });
    const ig = p.instagram_business_account;
    if (canIg && ig && /^\d{5,25}$/.test(ig.id))
      out.push({ provider: "instagram", sub: ig.id, name: ig.username ? `@${ig.username}` : ig.name ?? `Instagram ${ig.id}`, handle: ig.username, picture: ig.profile_picture_url,
        authorUrn: `instagram:fb:${ig.id}`, kindLabel: `Instagram professional account · via ${p.name}`,
        scopes: granted.filter((s) => META_IG_PERMISSIONS.includes(s)), tokens: { accessToken: p.access_token, expiresIn: pageSeconds } });
  }
  // Instagram accounts granted to the app whose Page is not in /me/accounts: use the login token itself.
  if (canIg) {
    const targets = new Set((granular ?? []).filter((g) => g.scope === "instagram_basic").flatMap((g) => g.target_ids ?? []));
    for (const id of targets) {
      if (!/^\d{5,25}$/.test(id) || out.some((o) => o.provider === "instagram" && o.sub === id)) continue;
      const ig = await graphGet(id, { fields: "id,username,name,profile_picture_url", access_token: userToken }, "Instagram account lookup").catch(() => null);
      if (!ig || String(ig.id) !== id) continue;
      const username = typeof ig.username === "string" ? ig.username : undefined;
      out.push({ provider: "instagram", sub: id, name: username ? `@${username}` : `Instagram ${id}`, handle: username, picture: typeof ig.profile_picture_url === "string" ? ig.profile_picture_url : undefined,
        authorUrn: `instagram:fb:${id}`, kindLabel: "Instagram professional account", scopes: granted.filter((s) => META_IG_PERMISSIONS.includes(s)), tokens: { accessToken: userToken, expiresIn: pageSeconds } });
    }
  }
  return out;
}

/** Plain-language list of permissions the owner did not grant (shown on the selection screen). */
export function missingMetaPermissions(granted: string[]) {
  return [...META_PAGE_PERMISSIONS, ...META_IG_PERMISSIONS].filter((p) => !granted.includes(p));
}

const facebook: OAuthProvider = {
  id: "facebook", label: "Facebook Page", publishScope: "pages_manage_posts", usesPkce: false,
  configured: () => { const e = env(); return Boolean(e.FACEBOOK_APP_ID && e.FACEBOOK_APP_SECRET && e.FACEBOOK_REDIRECT_URI && e.FACEBOOK_CONFIG_ID); },
  missingConfig: () => { const e = env(); return [!e.FACEBOOK_APP_ID && "FACEBOOK_APP_ID", !e.FACEBOOK_APP_SECRET && "FACEBOOK_APP_SECRET", !e.FACEBOOK_REDIRECT_URI && "FACEBOOK_REDIRECT_URI", !e.FACEBOOK_CONFIG_ID && "FACEBOOK_CONFIG_ID"].filter(Boolean) as string[]; },
  redirectUri: () => env().FACEBOOK_REDIRECT_URI,
  /**
   * Facebook Login for Business with a configuration (Meta docs): config_id replaces scope. A system-user-token
   * configuration requires the authorization-code grant: response_type=code and override_default_response_type=true.
   */
  authorizeUrl({ state }) {
    const e = env();
    const u = new URL(`https://www.facebook.com/${facebookVersion()}/dialog/oauth`);
    u.search = new URLSearchParams({ client_id: e.FACEBOOK_APP_ID, redirect_uri: e.FACEBOOK_REDIRECT_URI, state, config_id: e.FACEBOOK_CONFIG_ID, response_type: "code", override_default_response_type: "true" }).toString();
    return u.toString();
  },
  async identify(code) {
    const e = env();
    const ex = await graphGet("oauth/access_token", { client_id: e.FACEBOOK_APP_ID, client_secret: e.FACEBOOK_APP_SECRET, redirect_uri: e.FACEBOOK_REDIRECT_URI, code }, "code exchange");
    let token = String(ex.access_token ?? "");
    if (!token) throw new AppError("OAUTH_EXCHANGE_FAILED", "Meta returned no access token", 502);
    let info = await inspectMetaToken(token);
    // A User-token configuration returns a short-lived token: exchange it for a long-lived one (~60 days).
    // System-user tokens report expires_at = 0 (no expiry) and are kept as they are.
    if (info.expires_at && info.expires_at * 1000 < Date.now() + 7 * 86400_000) {
      const long = await graphGet("oauth/access_token", { grant_type: "fb_exchange_token", client_id: e.FACEBOOK_APP_ID, client_secret: e.FACEBOOK_APP_SECRET, fb_exchange_token: token }, "long-lived token exchange");
      if (long.access_token) { token = String(long.access_token); info = await inspectMetaToken(token); }
    }
    const granted = info.scopes ?? [];
    const choices = await discoverMetaAssets(token, granted, info.granular_scopes);
    if (!choices.length) {
      const missing = missingMetaPermissions(granted).filter((p) => ["pages_show_list", "instagram_basic"].includes(p));
      throw new AppError("META_NO_ASSETS", missing.length
        ? `Meta did not grant ${missing.join(" and ")}, so no Pages or Instagram accounts can be listed. Connect again and allow them.`
        : "No Facebook Page or Instagram professional account was shared with Torch Growth. Connect again and select at least one in Meta's dialog.", 400);
    }
    return { ...choices[0]!, choices, grantedScopes: granted, tokenType: info.type ?? null, tokenExpiresAt: info.expires_at ? info.expires_at : null };
  },
};

// ---- Meta advertising accounts: the same Meta app with a login configuration of its own, so that publishing never asks for rights over money.
export const META_ADS_SCOPES = ["ads_management", "ads_read"];
const metaAds: OAuthProvider = {
  id: "meta_ads", label: "Meta advertising account", publishScope: "ads_management", usesPkce: false,
  configured: () => metaAds.missingConfig().length === 0,
  missingConfig: () => (["FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET", "META_ADS_REDIRECT_URI", "META_ADS_CONFIG_ID"] as const).filter((k) => !env()[k]),
  redirectUri: () => env().META_ADS_REDIRECT_URI,
  authorizeUrl({ state }) { const e = env(), u = new URL(`https://www.facebook.com/${facebookVersion()}/dialog/oauth`); u.search = new URLSearchParams({ client_id: e.FACEBOOK_APP_ID, redirect_uri: e.META_ADS_REDIRECT_URI, state, config_id: e.META_ADS_CONFIG_ID, response_type: "code", override_default_response_type: "true" }).toString(); return u.toString(); },
  async identify(code) {
    const e = env(), ex = await graphGet("oauth/access_token", { client_id: e.FACEBOOK_APP_ID, client_secret: e.FACEBOOK_APP_SECRET, redirect_uri: e.META_ADS_REDIRECT_URI, code }, "code exchange");
    let token = String(ex.access_token ?? ""); if (!token) throw new AppError("OAUTH_EXCHANGE_FAILED", "Meta returned no access token", 502);
    let info = await inspectMetaToken(token);
    if (info.expires_at && info.expires_at * 1000 < Date.now() + 7 * 86400_000) { const long = await graphGet("oauth/access_token", { grant_type: "fb_exchange_token", client_id: e.FACEBOOK_APP_ID, client_secret: e.FACEBOOK_APP_SECRET, fb_exchange_token: token }, "long-lived token exchange"); if (long.access_token) { token = String(long.access_token); info = await inspectMetaToken(token); } }
    const scopes = (info.scopes ?? []).filter((s) => META_ADS_SCOPES.includes(s)); if (!scopes.includes("ads_management")) throw new AppError("META_PERMISSION_MISSING", "Meta did not grant the permission to manage ads. Connect again and allow it.", 403);
    const list = await graphGet("me/adaccounts", { fields: "account_id,name,currency,account_status", limit: "100", access_token: token }, "advertising account list"), expiresIn = info.expires_at ? Math.max(60, info.expires_at - Math.floor(Date.now() / 1000)) : PAGE_TOKEN_SECONDS;
    const choices: OAuthIdentity[] = ((list.data ?? []) as { account_id: string; name?: string; currency?: string }[]).filter((a) => /^\d{5,25}$/.test(a.account_id)).map((a) => ({ provider: "meta_ads", sub: a.account_id, name: `${a.name ?? "Advertising account"}${a.currency ? ` (${a.currency})` : ""}`, authorUrn: `meta_ads:account:${a.account_id}`, kindLabel: "Meta advertising account", scopes, tokens: { accessToken: token, expiresIn } }));
    if (!choices.length) throw new AppError("META_NO_ASSETS", "No advertising account was shared with Torch Growth. Connect again and choose one in Meta's dialog.", 400);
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

const registry: Partial<Record<OAuthPlatform, OAuthProvider>> = { linkedin, youtube, instagram, facebook, tiktok, google_ads: googleAds, meta_ads: metaAds };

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

/** True when the connection's granted permissions include the platform's publishing permission (or its Meta equivalent). */
export function canPublishWith(provider: string, scopes: readonly string[]): boolean {
  try { return scopeGranted(scopes, publishScopeFor(provider)); } catch { return false; }
}

/**
 * How Instagram accounts are connected on this server. New Meta apps must use Unified Login (Facebook Login for
 * Business); the standalone Instagram Login provider is kept only for installations that already use it.
 */
export function instagramConnectMode(): { via: "facebook" | "instagram" | null; missing: string[] } {
  const fb = oauthProvider("facebook");
  if (fb.configured()) return { via: "facebook", missing: [] };
  const ig = oauthProvider("instagram");
  if (ig.configured()) return { via: "instagram", missing: [] };
  return { via: null, missing: fb.missingConfig() };
}
