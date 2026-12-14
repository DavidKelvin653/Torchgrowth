import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

export const LINKEDIN_AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
export const LINKEDIN_TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
export const LINKEDIN_REVOKE_URL = "https://www.linkedin.com/oauth/v2/revoke";
export const LINKEDIN_ISSUER = "https://www.linkedin.com/oauth";
export const LINKEDIN_JWKS_URL = "https://www.linkedin.com/oauth/openid/jwks";
export const LINKEDIN_USERINFO_URL = "https://api.linkedin.com/v2/userinfo";

export function buildAuthorizeUrl(state: string, nonce: string): string {
  const e = env();
  const u = new URL(LINKEDIN_AUTH_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", e.LINKEDIN_CLIENT_ID);
  u.searchParams.set("redirect_uri", e.LINKEDIN_REDIRECT_URI);
  u.searchParams.set("state", state);
  u.searchParams.set("nonce", nonce);
  u.searchParams.set("scope", e.LINKEDIN_SCOPES);
  return u.toString();
}

export type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
  id_token?: string;
};

export async function exchangeCode(code: string): Promise<TokenResponse> {
  const e = env();
  const res = await fetch(LINKEDIN_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: e.LINKEDIN_REDIRECT_URI,
      client_id: e.LINKEDIN_CLIENT_ID,
      client_secret: e.LINKEDIN_CLIENT_SECRET,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new AppError("OAUTH_EXCHANGE_FAILED", `LinkedIn token exchange failed (${res.status})`, 502);
  const j = (await res.json()) as TokenResponse;
  if (!j.access_token || !j.expires_in) throw new AppError("OAUTH_EXCHANGE_FAILED", "LinkedIn token response incomplete", 502);
  return j;
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

/** Validates the OIDC id_token: signature (JWKS), issuer, audience, expiry and nonce. */
export async function verifyIdToken(idToken: string, expectedNonce: string): Promise<{ sub: string; name?: string; picture?: string }> {
  jwks ??= createRemoteJWKSet(new URL(LINKEDIN_JWKS_URL));
  const { payload } = await jwtVerify(idToken, jwks, { issuer: LINKEDIN_ISSUER, audience: env().LINKEDIN_CLIENT_ID });
  if (payload.nonce !== expectedNonce) throw new AppError("OIDC_NONCE_MISMATCH", "OIDC nonce mismatch", 400);
  if (!payload.sub) throw new AppError("OIDC_NO_SUBJECT", "OIDC token has no subject", 400);
  return { sub: payload.sub, name: payload.name as string | undefined, picture: payload.picture as string | undefined };
}

export async function fetchUserInfo(accessToken: string): Promise<{ sub: string; name?: string; picture?: string }> {
  const res = await fetch(LINKEDIN_USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new AppError("OIDC_USERINFO_FAILED", `LinkedIn userinfo failed (${res.status})`, 502);
  const j = (await res.json()) as { sub?: string; name?: string; picture?: string };
  if (!j.sub) throw new AppError("OIDC_NO_SUBJECT", "LinkedIn userinfo returned no subject", 502);
  return { sub: j.sub, name: j.name, picture: j.picture };
}

/** Member author URN for personal posting, derived from the OIDC subject. */
export function personUrn(sub: string): string {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(sub)) throw new AppError("OIDC_BAD_SUBJECT", "Unexpected LinkedIn subject format", 502);
  return `urn:li:person:${sub}`;
}

export async function revokeToken(accessToken: string): Promise<boolean> {
  const e = env();
  try {
    const res = await fetch(LINKEDIN_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: e.LINKEDIN_CLIENT_ID, client_secret: e.LINKEDIN_CLIENT_SECRET, token: accessToken }),
      signal: AbortSignal.timeout(15000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
