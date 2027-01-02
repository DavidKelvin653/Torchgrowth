import { q, q1, tx, type Queryable, pool } from "@/lib/db";
import { decryptSecret, encryptSecret, randomToken, sha256Hex } from "@/lib/crypto";
import { mockProviderAllowed } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { audit, notify } from "@/lib/audit";
import { personUrn } from "@/providers/linkedin/oauth";
import { YOUTUBE_READ_SCOPE, canPublishWith, missingMetaPermissions, oauthProvider, pkcePair, publishScopeFor, scopeGranted, type OAuthIdentity } from "@/providers/oauth";
import type { ConnectionAuth } from "@/providers/types";

export type ConnectionRow = {
  id: string;
  workspace_id: string;
  provider: "linkedin" | "youtube" | "instagram" | "facebook" | "tiktok" | "google_ads" | "meta_ads" | "mock";
  external_account_id: string;
  author_urn: string;
  display_name: string | null;
  avatar_url: string | null;
  status: "PENDING_CONFIRMATION" | "ACTIVE" | "REAUTH_REQUIRED" | "ACCOUNT_MISMATCH" | "DISCONNECTED";
  scopes: string[];
  token_ciphertext: string | null;
  token_expires_at: Date | null;
  refresh_ciphertext: string | null;
  external_handle: string | null;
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
    canPublish: canPublishWith(c.provider, c.scopes),
    /** OAuth flow used to (re)connect this account. */
    connectVia: c.provider === "instagram" && c.author_urn.startsWith("instagram:fb:") ? "facebook" : c.provider,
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

/** Starts OAuth for any supported platform. State is random, single-use, hashed at rest and bound to user + workspace + redirect. */
export async function startConnect(platform: string, userId: string, workspaceId: string, reconnectConnectionId?: string) {
  const prov = oauthProvider(platform);
  if (!prov.configured()) throw new AppError(`${platform.toUpperCase()}_NOT_CONFIGURED`, `${prov.label} app credentials are not configured on the server (missing ${prov.missingConfig().join(", ")}).`, 503);
  if (reconnectConnectionId) {
    // Instagram accounts connected through Meta Unified Login reconnect through the Facebook login.
    const c = await q1(`SELECT 1 FROM social_connections WHERE id=$1 AND workspace_id=$2 AND (provider=$3 OR ($3='facebook' AND provider='instagram' AND author_urn LIKE 'instagram:fb:%'))`, [reconnectConnectionId, workspaceId, platform]);
    if (!c) throw notFound("Connected account");
  } else await (await import("./plan-limits")).assertFeature(workspaceId, "social");
  const state = randomToken(32);
  const nonce = randomToken(24);
  const pkce = prov.usesPkce ? pkcePair() : null;
  const stateId = await q1<{ id: string }>(
    `INSERT INTO oauth_states(state_hash, nonce, user_id, workspace_id, provider, redirect_uri, purpose, reconnect_connection_id, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(mins => $9)) RETURNING id`,
    [sha256Hex(state), nonce, userId, workspaceId, platform, prov.redirectUri(), reconnectConnectionId ? "reconnect" : "connect", reconnectConnectionId ?? null, STATE_TTL_MIN],
  );
  if (pkce) await q(`UPDATE oauth_states SET code_verifier_ciphertext=$2 WHERE id=$1`, [stateId!.id, encryptSecret(pkce.verifier, `oauth_state:${stateId!.id}`).ciphertext]);
  return prov.authorizeUrl({ state, nonce, codeChallenge: pkce?.challenge });
}

export const startLinkedInConnect = (userId: string, workspaceId: string, reconnectConnectionId?: string) => startConnect("linkedin", userId, workspaceId, reconnectConnectionId);

type IdentityFetcher = (code: string, nonce: string) => Promise<{ sub: string; name?: string; picture?: string; token: { access_token: string; expires_in: number; refresh_token?: string; refresh_token_expires_in?: number; scope?: string } }>;
type Identify = (code: string, ctx: { nonce: string; codeVerifier?: string }) => Promise<OAuthIdentity>;

/**
 * Completes OAuth for any platform. Validates the one-time state (bound to user + workspace + redirect
 * + platform, unexpired, unconsumed), exchanges the code server-side, and stores an UNCONFIRMED
 * binding. If a reconnect returns a different account the existing binding is NOT replaced.
 */
export async function completeConnect(
  platform: string,
  userId: string,
  params: { state: string | null; code: string | null; error: string | null },
  identify?: Identify,
): Promise<{ workspaceId: string; connectionId: string; outcome: "pending_confirmation" | "reconnected" | "mismatch" | "select_account"; choiceId?: string }> {
  const prov = oauthProvider(platform);
  if (!params.state) throw new AppError("OAUTH_STATE_MISSING", "Missing OAuth state", 400);
  // Consume the state atomically: replay, expired, wrong-user or wrong-platform state yields nothing.
  const st = await q1<{ id: string; nonce: string; workspace_id: string; redirect_uri: string; purpose: string; reconnect_connection_id: string | null; code_verifier_ciphertext: string | null }>(
    `UPDATE oauth_states SET consumed_at = now()
      WHERE state_hash = $1 AND user_id = $2 AND provider = $3 AND consumed_at IS NULL AND expires_at > now()
      RETURNING id, nonce, workspace_id, redirect_uri, purpose, reconnect_connection_id, code_verifier_ciphertext`,
    [sha256Hex(params.state), userId, platform],
  );
  if (!st) throw new AppError("OAUTH_STATE_INVALID", "This connection link is invalid, expired or already used. Start again.", 400);
  if (st.redirect_uri !== prov.redirectUri()) throw new AppError("OAUTH_REDIRECT_MISMATCH", "Redirect URI changed during authorization", 400);
  if (params.error) throw new AppError("OAUTH_DENIED", /cancel|denied/i.test(params.error) ? `${prov.label} authorization was cancelled` : `${prov.label} authorization was not granted`, 400);
  if (!params.code) throw new AppError("OAUTH_CODE_MISSING", "Missing authorization code", 400);
  const codeVerifier = st.code_verifier_ciphertext ? decryptSecret(st.code_verifier_ciphertext, `oauth_state:${st.id}`) : undefined;

  const ident = await (identify ?? prov.identify.bind(prov))(params.code, { nonce: st.nonce, codeVerifier });
  // Reconnecting one account from a multi-account login (Meta Unified Login): refresh exactly that account.
  if (ident.choices && ident.choices.length && st.purpose === "reconnect" && st.reconnect_connection_id) {
    const ex = await q1<{ provider: string; external_account_id: string }>(`SELECT provider, external_account_id FROM social_connections WHERE id=$1 AND workspace_id=$2`, [st.reconnect_connection_id, st.workspace_id]);
    const same = ex && ident.choices.find((c) => (c.provider ?? platform) === ex.provider && c.sub === ex.external_account_id);
    if (!same) throw new AppError("RECONNECT_ACCOUNT_NOT_GRANTED", "That account was not included in this login. Connect again and select it in Meta's dialog.", 400);
    return bindIdentity(st, userId, ex!.provider, same);
  }
  // Several accounts (e.g. Facebook Pages and Instagram accounts): store the encrypted candidates and let the owner choose.
  if (ident.choices && (ident.choices.length > 1 || ident.grantedScopes)) {
    const labels = ident.choices.map((c) => ({ key: `${c.provider ?? platform}:${c.sub}`, provider: c.provider ?? platform, sub: c.sub, name: c.name ?? c.sub, picture: c.picture ?? null, kind: c.kindLabel ?? null,
      canPublish: canPublishWith(c.provider ?? platform, c.scopes) }));
    const meta = ident.grantedScopes ? { missing: missingMetaPermissions(ident.grantedScopes), tokenType: ident.tokenType ?? null, expiresAt: ident.tokenExpiresAt ?? null } : null;
    const choice = await q1<{ id: string }>(
      `INSERT INTO oauth_account_choices(user_id, workspace_id, provider, purpose, reconnect_connection_id, choices_ciphertext, labels) VALUES ($1,$2,$3,$4,$5,'pending',$6) RETURNING id`,
      [userId, st.workspace_id, platform, st.purpose, st.reconnect_connection_id, JSON.stringify(meta ? { items: labels, meta } : labels)]);
    await q(`UPDATE oauth_account_choices SET choices_ciphertext=$2 WHERE id=$1`, [choice!.id, encryptSecret(JSON.stringify(ident.choices), `oauth_choice:${choice!.id}`).ciphertext]);
    return { workspaceId: st.workspace_id, connectionId: "", outcome: "select_account" as const, choiceId: choice!.id };
  }
  const single = ident.choices?.length === 1 ? { ...ident.choices[0]!, choices: undefined } : ident;
  return bindIdentity(st, userId, single.provider ?? platform, single);
}

type StateInfo = { workspace_id: string; purpose: string; reconnect_connection_id: string | null };

export type ChoiceLabel = { key: string; provider: string; sub: string; name: string; picture: string | null; kind: string | null; canPublish: boolean };
const normLabels = (provider: string, raw: unknown): { items: ChoiceLabel[]; meta: { missing: string[]; tokenType: string | null; expiresAt: number | null } | null } => {
  if (Array.isArray(raw)) return { items: (raw as { sub: string; name: string; picture: string | null }[]).map((l) => ({ key: `${provider}:${l.sub}`, provider, sub: l.sub, name: l.name, picture: l.picture, kind: null, canPublish: true })), meta: null };
  return raw as { items: ChoiceLabel[]; meta: { missing: string[]; tokenType: string | null; expiresAt: number | null } };
};

/**
 * Owner picked one or more accounts (e.g. Facebook Pages and Instagram accounts) after OAuth. Single use, expires
 * after 15 minutes; only accounts offered by that login can be bound. Each becomes its own unconfirmed connection.
 */
export async function completeAccountChoice(userId: string, choiceId: string, keys: string | string[]) {
  const wanted = [...new Set(Array.isArray(keys) ? keys : [keys])];
  if (!wanted.length) throw new AppError("CHOICE_EMPTY", "Select at least one account", 400);
  const ch = await q1<{ id: string; workspace_id: string; provider: string; purpose: string; reconnect_connection_id: string | null; choices_ciphertext: string }>(
    `UPDATE oauth_account_choices SET consumed_at=now() WHERE id=$1 AND user_id=$2 AND consumed_at IS NULL AND expires_at > now()
        AND EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=oauth_account_choices.workspace_id AND m.user_id=$2 AND m.role IN ('owner','manager')) RETURNING *`, [choiceId, userId]);
  if (!ch) throw new AppError("CHOICE_INVALID", "This selection has expired or was already used. Connect again.", 400);
  const choices = JSON.parse(decryptSecret(ch.choices_ciphertext, `oauth_choice:${ch.id}`)) as OAuthIdentity[];
  const keyOf = (c: OAuthIdentity) => `${c.provider ?? ch.provider}:${c.sub}`;
  // Legacy single-choice callers send the bare account ID.
  const picked = wanted.map((k) => choices.find((c) => keyOf(c) === k || c.sub === k));
  await q(`UPDATE oauth_account_choices SET choices_ciphertext='consumed' WHERE id=$1`, [ch.id]);
  if (picked.some((p) => !p)) throw new AppError("CHOICE_INVALID", "That account was not offered", 400);
  const results = [];
  for (const p of picked) results.push({ provider: p!.provider ?? ch.provider, name: p!.name ?? p!.sub, ...(await bindIdentity(ch, userId, p!.provider ?? ch.provider, p!)) });
  const first = results[0]!;
  return { ...first, connections: results.map((r) => ({ id: r.connectionId, provider: r.provider, name: r.name, outcome: r.outcome })) };
}

export async function accountChoiceLabels(userId: string, choiceId: string) {
  const r = await q1<{ provider: string; labels: unknown }>(`SELECT provider, labels FROM oauth_account_choices WHERE id=$1 AND user_id=$2 AND consumed_at IS NULL AND expires_at > now()`, [choiceId, userId]);
  return r ? { provider: r.provider, ...normLabels(r.provider, r.labels) } : null;
}

async function bindIdentity(st: StateInfo, userId: string, platform: string, ident: OAuthIdentity): Promise<{ workspaceId: string; connectionId: string; outcome: "pending_confirmation" | "reconnected" | "mismatch" | "select_account"; choiceId?: string }> {
  const prov = oauthProvider(platform);
  const expiresAt = new Date(Date.now() + ident.tokens.expiresIn * 1000);
  const refreshExpiresAt = ident.tokens.refreshExpiresIn ? new Date(Date.now() + ident.tokens.refreshExpiresIn * 1000) : null;

  return tx(async (c) => {
    if (st.purpose === "reconnect" && st.reconnect_connection_id) {
      const existing = await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 AND workspace_id=$2 FOR UPDATE`, [st.reconnect_connection_id, st.workspace_id], c);
      if (!existing) throw notFound("Connected account");
      if (existing.external_account_id !== ident.sub) {
        await q(
          `UPDATE social_connections SET status='ACCOUNT_MISMATCH', pending_external_account_id=$2, pending_display_name=$3,
              status_reason=$4, updated_at=now() WHERE id=$1`,
          [existing.id, ident.sub, ident.name ?? null, `Reconnect returned a different ${prov.label} account; existing schedules paused`],
          c,
        );
        await q(`UPDATE campaigns SET status='PAUSED', updated_at=now() WHERE connection_id=$1 AND status='ACTIVE'`, [existing.id], c);
        await audit({ workspaceId: st.workspace_id, actor: `user:${userId}`, action: "connection.reconnect_mismatch", entityType: "social_connection", entityId: existing.id }, c);
        await notify({ workspaceId: st.workspace_id, severity: "danger", kind: "account_mismatch", message: `Reconnect returned a different ${prov.label} account (${ident.name ?? "unknown"}). Campaigns using this connection were paused. The original binding was kept.`, entityType: "social_connection", entityId: existing.id }, c);
        return { workspaceId: st.workspace_id, connectionId: existing.id, outcome: "mismatch" as const };
      }
      // Google only returns a refresh token on first consent; keep the stored one if a new one is absent.
      await storeTokens(c, existing.id, ident.tokens.accessToken, ident.tokens.refreshToken, expiresAt, refreshExpiresAt, !ident.tokens.refreshToken);
      await q(
        `UPDATE social_connections SET status=CASE WHEN confirmed_at IS NULL THEN 'PENDING_CONFIRMATION' ELSE 'ACTIVE' END,
            scopes=$2, display_name=$3, avatar_url=$4, external_handle=COALESCE($5, external_handle), status_reason=NULL, pending_external_account_id=NULL, pending_display_name=NULL,
            last_checked_at=now(), updated_at=now() WHERE id=$1`,
        [existing.id, ident.scopes, ident.name ?? existing.display_name, ident.picture ?? existing.avatar_url, ident.handle ?? null],
        c,
      );
      await audit({ workspaceId: st.workspace_id, actor: `user:${userId}`, action: "connection.reconnect", entityType: "social_connection", entityId: existing.id, metadata: { scopes: ident.scopes, platform } }, c);
      return { workspaceId: st.workspace_id, connectionId: existing.id, outcome: "reconnected" as const };
    }

    const row = await q1<{ id: string; confirmed_at: Date | null }>(
      `INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, display_name, avatar_url, external_handle, status, scopes, last_checked_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING_CONFIRMATION',$8, now())
       ON CONFLICT (workspace_id, provider, external_account_id) DO UPDATE SET
         display_name=EXCLUDED.display_name, avatar_url=EXCLUDED.avatar_url, external_handle=EXCLUDED.external_handle, scopes=EXCLUDED.scopes, last_checked_at=now(), updated_at=now(),
         status=CASE WHEN social_connections.status='DISCONNECTED' THEN 'PENDING_CONFIRMATION' ELSE social_connections.status END
       RETURNING id, confirmed_at`,
      [st.workspace_id, platform, ident.sub, ident.authorUrn, ident.name ?? null, ident.picture ?? null, ident.handle ?? null, ident.scopes],
      c,
    );
    await storeTokens(c, row!.id, ident.tokens.accessToken, ident.tokens.refreshToken, expiresAt, refreshExpiresAt);
    await audit({ workspaceId: st.workspace_id, actor: `user:${userId}`, action: "connection.connect", entityType: "social_connection", entityId: row!.id, metadata: { scopes: ident.scopes, platform } }, c);
    return { workspaceId: st.workspace_id, connectionId: row!.id, outcome: "pending_confirmation" as const };
  });
}

/** Backwards-compatible LinkedIn entry point (existing tests pass a legacy identity fetcher). */
export async function completeLinkedInConnect(userId: string, params: { state: string | null; code: string | null; error: string | null }, fetchIdentity?: IdentityFetcher) {
  const identify: Identify | undefined = fetchIdentity
    ? async (code, { nonce }) => {
        const i = await fetchIdentity(code, nonce);
        return { sub: i.sub, name: i.name, picture: i.picture, authorUrn: personUrn(i.sub), scopes: (i.token.scope ?? "").split(/[ ,]+/).filter(Boolean),
          tokens: { accessToken: i.token.access_token, expiresIn: i.token.expires_in, refreshToken: i.token.refresh_token, refreshExpiresIn: i.token.refresh_token_expires_in, scope: i.token.scope } };
      }
    : undefined;
  return completeConnect("linkedin", userId, params, identify);
}

async function storeTokens(c: Queryable, connectionId: string, access: string, refresh: string | undefined, expiresAt: Date, refreshExpiresAt: Date | null, keepExistingRefresh = false) {
  const a = encryptSecret(access, aad(connectionId));
  const r = refresh ? encryptSecret(refresh, aad(connectionId) + ":refresh").ciphertext : null;
  await q(
    `UPDATE social_connections SET token_ciphertext=$2, refresh_ciphertext=CASE WHEN $7::boolean THEN refresh_ciphertext ELSE $3 END, token_key_version=$4, token_expires_at=$5,
        refresh_expires_at=CASE WHEN $7::boolean THEN refresh_expires_at ELSE $6 END WHERE id=$1`,
    [connectionId, a.ciphertext, r, a.keyVersion, expiresAt, refreshExpiresAt, keepExistingRefresh],
    c,
  );
}

/**
 * Refreshes an expiring access token when the platform supports it (YouTube/Google: ~1h access
 * tokens + refresh token). Serialized per connection with a row lock. invalid_grant → REAUTH_REQUIRED.
 */
async function refreshIfNeeded(conn: ConnectionRow): Promise<string | null> {
  if (conn.provider === "mock" || !conn.refresh_ciphertext || !conn.token_expires_at) return null;
  const prov = oauthProvider(conn.provider);
  if (!prov.refresh) return null;
  const windowMs = (prov.refreshWindowSec ?? 300) * 1000;
  if (conn.token_expires_at.getTime() > Date.now() + windowMs) return null;
  return tx(async (c) => {
    const cur = (await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 FOR UPDATE`, [conn.id], c))!;
    if (cur.token_expires_at && cur.token_expires_at.getTime() > Date.now() + windowMs) return decryptSecret(cur.token_ciphertext!, aad(cur.id)); // refreshed concurrently
    const stillValid = cur.token_expires_at && cur.token_expires_at.getTime() > Date.now() + 60_000;
    try {
      const t = await prov.refresh!(decryptSecret(cur.refresh_ciphertext!, aad(cur.id) + ":refresh"));
      await storeTokens(c, cur.id, t.accessToken, t.refreshToken, new Date(Date.now() + t.expiresIn * 1000), null, !t.refreshToken);
      return t.accessToken;
    } catch (e) {
      // An early (proactive) refresh that fails must not block a token that is still valid.
      if (stillValid && !(e instanceof AppError && e.code === "REAUTH_REQUIRED")) return decryptSecret(cur.token_ciphertext!, aad(cur.id));
      if (e instanceof AppError && e.code === "REAUTH_REQUIRED") return null;
      throw e;
    }
  });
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

function disconnectHint(provider: string) {
  if (provider === "facebook" || provider === "instagram")
    return "Disconnected in Torch. Meta access for other Pages or accounts from the same login is unchanged; to remove Torch Growth entirely, open Meta Business Settings > Integrations > Connected apps (or Facebook Settings > Business integrations) and remove it.";
  if (provider === "linkedin") return "Disconnected locally. Remove app access at LinkedIn Settings > Data privacy > Permitted services if desired.";
  return "Disconnected locally. You can also remove Torch Growth's access in the platform's own app settings.";
}

export async function disconnectConnection(userId: string, workspaceId: string, connectionId: string) {
  const conn = await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 AND workspace_id=$2`, [connectionId, workspaceId]);
  if (!conn) throw notFound("Connected account");
  let revoked = false;
  if (conn.provider !== "mock" && conn.token_ciphertext) {
    try {
      const prov = oauthProvider(conn.provider);
      revoked = prov.revoke ? await prov.revoke(decryptSecret(conn.token_ciphertext, aad(conn.id))) : false;
    } catch {
      revoked = false;
    }
  }
  await tx(async (c) => {
    await q(
      `UPDATE social_connections SET status='DISCONNECTED', token_ciphertext=NULL, refresh_ciphertext=NULL, confirmed_at=NULL,
          status_reason=$2, updated_at=now() WHERE id=$1`,
      [connectionId, revoked ? `Disconnected; token revoked at ${conn.provider === "linkedin" ? "LinkedIn" : "the platform"}` : disconnectHint(conn.provider)],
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
  return authForOperation(workspaceId, connectionId, expectedAuthorUrn, c, "publish");
}

export function authForHealthCheck(workspaceId: string, connectionId: string, expectedAuthorUrn: string) {
  return authForOperation(workspaceId, connectionId, expectedAuthorUrn, pool(), "health");
}

async function authForOperation(workspaceId: string, connectionId: string, expectedAuthorUrn: string, c: Queryable, operation: "publish" | "health") {
  const conn = await q1<ConnectionRow>(`SELECT * FROM social_connections WHERE id=$1 AND workspace_id=$2`, [connectionId, workspaceId], c);
  if (!conn) throw new AppError("CONNECTION_NOT_FOUND", "Connection not found in this workspace", 404);
  if (conn.author_urn !== expectedAuthorUrn) throw new AppError("AUTHOR_MISMATCH", "Approved content is bound to a different account", 409);
  if (conn.status === "REAUTH_REQUIRED" || !conn.token_ciphertext) throw new AppError("REAUTH_REQUIRED", "Account must be reconnected", 401);
  if (conn.status !== "ACTIVE" || !conn.confirmed_at) throw new AppError("CONNECTION_NOT_ACTIVE", `Account is ${conn.status}; owner confirmation required`, 409);
  // YouTube channels.list(mine=true) reads the channel identity. Upload access is independent.
  const needScope = operation === "health" && conn.provider === "youtube"
    ? YOUTUBE_READ_SCOPE
    : publishScopeFor(conn.provider);
  if (!scopeGranted(conn.scopes, needScope)) throw new AppError("MISSING_SCOPE", `Account is missing the ${needScope} permission`, 403);
  const refreshed = await refreshIfNeeded(conn);
  if (refreshed) return { auth: { accessToken: refreshed, authorUrn: conn.author_urn, connectionId: conn.id }, provider: conn.provider };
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
