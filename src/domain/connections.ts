import { q, q1, tx, type Queryable, pool } from "@/lib/db";
import { decryptSecret, encryptSecret, randomToken, sha256Hex } from "@/lib/crypto";
import { env, linkedinConfigured, mockProviderAllowed } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { audit, notify } from "@/lib/audit";
import { buildAuthorizeUrl, exchangeCode, fetchUserInfo, personUrn, revokeToken, verifyIdToken } from "@/providers/linkedin/oauth";
import type { ConnectionAuth } from "@/providers/types";

export type ConnectionRow = {
  id: string;
  workspace_id: string;
  provider: "linkedin" | "mock";
  external_account_id: string;
  author_urn: string;
  display_name: string | null;
  avatar_url: string | null;
  status: "PENDING_CONFIRMATION" | "ACTIVE" | "REAUTH_REQUIRED" | "ACCOUNT_MISMATCH" | "DISCONNECTED";
  scopes: string[];
  token_ciphertext: string | null;
  token_expires_at: Date | null;
  pending_external_account_id: string | null;
  pending_display_name: string | null;
  confirmed_at: Date | null;
  last_checked_at: Date | null;
  status_reason: string | null;
  last_check_ok: boolean | null;
  last_check_detail: string | null;
  created_at: Date;
};

export const PUBLISH_SCOPE = "w_member_social";
const STATE_TTL_MIN = 10;

/** Public (non-secret) projection for the UI. */
export function publicConnection(c: ConnectionRow) {
  return {
    id: c.id,
    provider: c.provider,
    displayName: c.display_name,
    avatarUrl: c.avatar_url,
    accountRef: maskRef(c.external_account_id),
    status: c.status,
    statusReason: c.status_reason,
    scopes: c.scopes,
    canPublish: c.scopes.includes(PUBLISH_SCOPE),
    tokenExpiresAt: c.token_expires_at,
    confirmedAt: c.confirmed_at,
    lastCheckedAt: c.last_checked_at,
    pendingDisplayName: c.pending_display_name,
    lastCheckOk: c.last_check_ok,
    lastCheckDetail: c.last_check_detail,
    pendingAccountRef: c.pending_external_account_id ? maskRef(c.pending_external_account_id) : null,
    isMock: c.provider === "mock",
  };
}

export function maskRef(id: string) {
  return id.length <= 6 ? "••" + id.slice(-2) : `${id.slice(0, 3)}••••${id.slice(-3)}`;
}

const aad = (connectionId: string) => `social_connection:${connectionId}`;

export async function startLinkedInConnect(userId: string, workspaceId: string, reconnectConnectionId?: string) {
  if (!linkedinConfigured()) throw new AppError("LINKEDIN_NOT_CONFIGURED", "LinkedIn app credentials are not configured on the server. See docs/linkedin-setup.md.", 503);
  if (reconnectConnectionId) {
    const c = await q1(`SELECT 1 FROM social_connections WHERE id=$1 AND workspace_id=$2`, [reconnectConnectionId, workspaceId]);
    if (!c) throw notFound("Connected account");
  }
  const state = randomToken(32);
  const nonce = randomToken(24);
  await q(
    `INSERT INTO oauth_states(state_hash, nonce, user_id, workspace_id, provider, redirect_uri, purpose, reconnect_connection_id, expires_at)
     VALUES ($1,$2,$3,$4,'linkedin',$5,$6,$7, now() + make_interval(mins => $8))`,
    [sha256Hex(state), nonce, userId, workspaceId, env().LINKEDIN_REDIRECT_URI, reconnectConnectionId ? "reconnect" : "connect", reconnectConnectionId ?? null, STATE_TTL_MIN],
  );
  return buildAuthorizeUrl(state, nonce);
}

type IdentityFetcher = (code: string, nonce: string) => Promise<{ sub: string; name?: string; picture?: string; token: { access_token: string; expires_in: number; refresh_token?: string; refresh_token_expires_in?: number; scope?: string } }>;

export const linkedInIdentity: IdentityFetcher = async (code, nonce) => {
  const token = await exchangeCode(code);
  let ident: { sub: string; name?: string; picture?: string };
  if (token.id_token) {
    ident = await verifyIdToken(token.id_token, nonce);
    const info = await fetchUserInfo(token.access_token);
    if (info.sub !== ident.sub) throw new AppError("OIDC_SUBJECT_MISMATCH", "LinkedIn identity mismatch between id_token and userinfo", 400);
    ident = { ...ident, name: info.name ?? ident.name, picture: info.picture ?? ident.picture };
  } else {
    // No id_token means "openid" scope was not granted: refuse rather than guess identity.
    throw new AppError("OIDC_REQUIRED", "LinkedIn did not return an OpenID identity. Enable 'Sign In with LinkedIn using OpenID Connect' for the app.", 400);
  }
  return { ...ident, token };
};

/**
 * Completes OAuth. Validates the one-time state (bound to user + workspace + redirect, unexpired,
 * unconsumed), exchanges the code server-side, and stores an UNCONFIRMED binding. If a reconnect
 * returns a different account the existing binding is NOT replaced.
 */
export async function completeLinkedInConnect(
  userId: string,
  params: { state: string | null; code: string | null; error: string | null },
  fetchIdentity: IdentityFetcher = linkedInIdentity,
): Promise<{ workspaceId: string; connectionId: string; outcome: "pending_confirmation" | "reconnected" | "mismatch" }> {
  if (!params.state) throw new AppError("OAUTH_STATE_MISSING", "Missing OAuth state", 400);
  // Consume the state atomically: replay or expired state yields nothing.
  const st = await q1<{ nonce: string; workspace_id: string; redirect_uri: string; purpose: string; reconnect_connection_id: string | null }>(
    `UPDATE oauth_states SET consumed_at = now()
      WHERE state_hash = $1 AND user_id = $2 AND consumed_at IS NULL AND expires_at > now()
      RETURNING nonce, workspace_id, redirect_uri, purpose, reconnect_connection_id`,
    [sha256Hex(params.state), userId],
  );
  if (!st) throw new AppError("OAUTH_STATE_INVALID", "This connection link is invalid, expired or already used. Start again.", 400);
  if (st.redirect_uri !== env().LINKEDIN_REDIRECT_URI) throw new AppError("OAUTH_REDIRECT_MISMATCH", "Redirect URI changed during authorization", 400);
  if (params.error) throw new AppError("OAUTH_DENIED", params.error === "user_cancelled_authorize" || params.error === "user_cancelled_login" ? "LinkedIn authorization was cancelled" : "LinkedIn authorization was not granted", 400);
  if (!params.code) throw new AppError("OAUTH_CODE_MISSING", "Missing authorization code", 400);

  const ident = await fetchIdentity(params.code, st.nonce);
  const scopes = (ident.token.scope ?? "").split(/[ ,]+/).filter(Boolean);
  const expiresAt = new Date(Date.now() + ident.token.expires_in * 1000);
  const refreshExpiresAt = ident.token.refresh_token_expires_in ? new Date(Date.now() + ident.token.refresh_token_expires_in * 1000) : null;

  return tx(async (c) => {
    if (st.purpose === "reconnect" && st.reconnect_connection_id) {
      const existing = await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 AND workspace_id=$2 FOR UPDATE`, [st.reconnect_connection_id, st.workspace_id], c);
      if (!existing) throw notFound("Connected account");
      if (existing.external_account_id !== ident.sub) {
        await q(
          `UPDATE social_connections SET status='ACCOUNT_MISMATCH', pending_external_account_id=$2, pending_display_name=$3,
              status_reason='Reconnect returned a different LinkedIn account; existing schedules paused', updated_at=now() WHERE id=$1`,
          [existing.id, ident.sub, ident.name ?? null],
          c,
        );
        await q(`UPDATE campaigns SET status='PAUSED', updated_at=now() WHERE connection_id=$1 AND status='ACTIVE'`, [existing.id], c);
        await audit({ workspaceId: st.workspace_id, actor: `user:${userId}`, action: "connection.reconnect_mismatch", entityType: "social_connection", entityId: existing.id }, c);
        await notify({ workspaceId: st.workspace_id, severity: "danger", kind: "account_mismatch", message: `Reconnect returned a different LinkedIn account (${ident.name ?? "unknown"}). Campaigns using this connection were paused. The original binding was kept.`, entityType: "social_connection", entityId: existing.id }, c);
        return { workspaceId: st.workspace_id, connectionId: existing.id, outcome: "mismatch" as const };
      }
      await storeTokens(c, existing.id, ident.token.access_token, ident.token.refresh_token, expiresAt, refreshExpiresAt);
      await q(
        `UPDATE social_connections SET status=CASE WHEN confirmed_at IS NULL THEN 'PENDING_CONFIRMATION' ELSE 'ACTIVE' END,
            scopes=$2, display_name=$3, avatar_url=$4, status_reason=NULL, pending_external_account_id=NULL, pending_display_name=NULL,
            last_checked_at=now(), updated_at=now() WHERE id=$1`,
        [existing.id, scopes, ident.name ?? existing.display_name, ident.picture ?? existing.avatar_url],
        c,
      );
      await audit({ workspaceId: st.workspace_id, actor: `user:${userId}`, action: "connection.reconnect", entityType: "social_connection", entityId: existing.id, metadata: { scopes } }, c);
      return { workspaceId: st.workspace_id, connectionId: existing.id, outcome: "reconnected" as const };
    }

    const row = await q1<{ id: string; confirmed_at: Date | null }>(
      `INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, display_name, avatar_url, status, scopes, last_checked_at)
       VALUES ($1,'linkedin',$2,$3,$4,$5,'PENDING_CONFIRMATION',$6, now())
       ON CONFLICT (workspace_id, provider, external_account_id) DO UPDATE SET
         display_name=EXCLUDED.display_name, avatar_url=EXCLUDED.avatar_url, scopes=EXCLUDED.scopes, last_checked_at=now(), updated_at=now(),
         status=CASE WHEN social_connections.status='DISCONNECTED' THEN 'PENDING_CONFIRMATION' ELSE social_connections.status END
       RETURNING id, confirmed_at`,
      [st.workspace_id, ident.sub, personUrn(ident.sub), ident.name ?? null, ident.picture ?? null, scopes],
      c,
    );
    await storeTokens(c, row!.id, ident.token.access_token, ident.token.refresh_token, expiresAt, refreshExpiresAt);
    await audit({ workspaceId: st.workspace_id, actor: `user:${userId}`, action: "connection.connect", entityType: "social_connection", entityId: row!.id, metadata: { scopes } }, c);
    return { workspaceId: st.workspace_id, connectionId: row!.id, outcome: "pending_confirmation" as const };
  });
}

async function storeTokens(c: Queryable, connectionId: string, access: string, refresh: string | undefined, expiresAt: Date, refreshExpiresAt: Date | null) {
  const a = encryptSecret(access, aad(connectionId));
  const r = refresh ? encryptSecret(refresh, aad(connectionId) + ":refresh").ciphertext : null;
  await q(
    `UPDATE social_connections SET token_ciphertext=$2, refresh_ciphertext=$3, token_key_version=$4, token_expires_at=$5, refresh_expires_at=$6 WHERE id=$1`,
    [connectionId, a.ciphertext, r, a.keyVersion, expiresAt, refreshExpiresAt],
    c,
  );
}

/** Demo-only: creates a clearly-labelled MOCK connection when ALLOW_MOCK_PROVIDER=true outside production. */
export async function connectMock(userId: string, workspaceId: string) {
  if (!mockProviderAllowed()) throw new AppError("MOCK_DISABLED", "Mock connections are disabled", 403);
  return tx(async (c) => {
    const sub = "mock-" + randomToken(6);
    const row = await q1<{ id: string }>(
      `INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, display_name, status, scopes, token_expires_at, last_checked_at)
       VALUES ($1,'mock',$2,$3,'MOCK LinkedIn profile (demo)','PENDING_CONFIRMATION','{openid,profile,w_member_social}', now() + interval '60 days', now()) RETURNING id`,
      [workspaceId, sub, `urn:li:person:${sub}`],
      c,
    );
    await storeTokens(c, row!.id, "mock-token-" + randomToken(8), undefined, new Date(Date.now() + 60 * 864e5), null);
    await audit({ workspaceId, actor: `user:${userId}`, action: "connection.connect_mock", entityType: "social_connection", entityId: row!.id }, c);
    return row!.id;
  });
}

export async function confirmConnection(userId: string, workspaceId: string, connectionId: string, acceptPending = false) {
  return tx(async (c) => {
    const conn = await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 AND workspace_id=$2 FOR UPDATE`, [connectionId, workspaceId], c);
    if (!conn) throw notFound("Connected account");
    if (conn.status === "ACCOUNT_MISMATCH") {
      if (!acceptPending) throw new AppError("ACCOUNT_MISMATCH", "This connection returned a different account. Disconnect it and connect the intended account as a new connection.", 409);
    }
    if (!conn.token_ciphertext) throw new AppError("NO_TOKEN", "Reconnect this account first", 409);
    if (conn.status === "DISCONNECTED" || conn.status === "REAUTH_REQUIRED") throw new AppError("REAUTH_REQUIRED", "Reconnect this account first", 409);
    await q(`UPDATE social_connections SET status='ACTIVE', confirmed_at=now(), status_reason=NULL, updated_at=now() WHERE id=$1`, [connectionId], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "connection.confirm", entityType: "social_connection", entityId: connectionId, metadata: { accountRef: maskRef(conn.external_account_id), name: conn.display_name } }, c);
  });
}

export async function disconnectConnection(userId: string, workspaceId: string, connectionId: string) {
  const conn = await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 AND workspace_id=$2`, [connectionId, workspaceId]);
  if (!conn) throw notFound("Connected account");
  let revoked = false;
  if (conn.provider === "linkedin" && conn.token_ciphertext) {
    try {
      revoked = await revokeToken(decryptSecret(conn.token_ciphertext, aad(conn.id)));
    } catch {
      revoked = false;
    }
  }
  await tx(async (c) => {
    await q(
      `UPDATE social_connections SET status='DISCONNECTED', token_ciphertext=NULL, refresh_ciphertext=NULL, confirmed_at=NULL,
          status_reason=$2, updated_at=now() WHERE id=$1`,
      [connectionId, revoked ? "Disconnected; token revoked at LinkedIn" : "Disconnected locally. Remove app access at LinkedIn Settings > Data privacy > Permitted services if desired."],
      c,
    );
    await q(`UPDATE campaigns SET status='PAUSED', updated_at=now() WHERE connection_id=$1 AND status='ACTIVE'`, [connectionId], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "connection.disconnect", entityType: "social_connection", entityId: connectionId, metadata: { revoked } }, c);
  });
  return { revoked };
}

/**
 * Pre-dispatch authorization check. Returns decrypted auth only when the connection is ACTIVE,
 * confirmed, in the expected workspace, bound to the expected author, has the publish scope and an
 * unexpired token. Otherwise throws a coded error and marks REAUTH_REQUIRED where applicable.
 */
export async function authForDispatch(workspaceId: string, connectionId: string, expectedAuthorUrn: string, c: Queryable = pool()): Promise<{ auth: ConnectionAuth; provider: string }> {
  const conn = await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 AND workspace_id=$2`, [connectionId, workspaceId], c);
  if (!conn) throw new AppError("CONNECTION_NOT_FOUND", "Connection not found in this workspace", 404);
  if (conn.author_urn !== expectedAuthorUrn) throw new AppError("AUTHOR_MISMATCH", "Approved content is bound to a different account", 409);
  if (conn.status === "REAUTH_REQUIRED" || !conn.token_ciphertext) throw new AppError("REAUTH_REQUIRED", "Account must be reconnected", 401);
  if (conn.status !== "ACTIVE" || !conn.confirmed_at) throw new AppError("CONNECTION_NOT_ACTIVE", `Account is ${conn.status}; owner confirmation required`, 409);
  if (!conn.scopes.includes(PUBLISH_SCOPE)) throw new AppError("MISSING_SCOPE", `Account is missing the ${PUBLISH_SCOPE} permission`, 403);
  if (conn.token_expires_at && conn.token_expires_at.getTime() < Date.now() + 60_000) {
    await markReauth(connectionId, "Access token expired", c);
    throw new AppError("REAUTH_REQUIRED", "Access token expired; reconnect the account", 401);
  }
  return { auth: { accessToken: decryptSecret(conn.token_ciphertext, aad(conn.id)), authorUrn: conn.author_urn, connectionId: conn.id }, provider: conn.provider };
}

export async function markReauth(connectionId: string, reason: string, c: Queryable = pool()) {
  const r = await q1<{ workspace_id: string; status: string }>(
    `UPDATE social_connections SET status='REAUTH_REQUIRED', status_reason=$2, updated_at=now() WHERE id=$1 AND status <> 'REAUTH_REQUIRED' RETURNING workspace_id, status`,
    [connectionId, reason],
    c,
  );
  if (r) await notify({ workspaceId: r.workspace_id, severity: "danger", kind: "reauth_required", message: `A connected account needs to be reconnected: ${reason}`, entityType: "social_connection", entityId: connectionId }, c);
}

export async function listConnections(workspaceId: string) {
  return q<ConnectionRow>(`SELECT * FROM social_connections WHERE workspace_id=$1 ORDER BY created_at`, [workspaceId]);
}
