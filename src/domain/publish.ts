import type { PoolClient } from "pg";
import { checkPermalink, PLATFORM_NAME } from "@/providers/permalinks";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { audit, notify } from "@/lib/audit";
import { log } from "@/lib/log";
import { assetPath } from "@/media/storage";
import { getProvider } from "@/providers/registry";
import { composeCommentary } from "@/providers/linkedin/text";
import { ProviderError, type ConnectionAuth, type LocalFile, type MediaKind, type PublishingProvider } from "@/providers/types";
import { authForDispatch, markReauth } from "./connections";
import { transition, type PostRow, type RevisionRow } from "./posts";
import type { PostState } from "./states";
import { enqueue } from "./queue";

export type PublishDeps = {
  now?: () => Date;
  provider?: (name: string) => PublishingProvider;
  mediaPollAttempts?: number;
  mediaPollDelayMs?: number;
  /** Test hook: called after SENDING is committed and before the provider call. */
  beforeSend?: () => Promise<void>;
};

const MAX_SAFE_RETRIES = 3;
const MAX_MEDIA_WAITS = 10;
const ACTOR = "worker";

export type PublishResult =
  | { outcome: "skipped"; reason: string }
  | { outcome: "accepted"; providerPostId: string }
  | { outcome: "state"; state: PostState; reason: string };

export function backoffSeconds(retry: number, retryAfter?: number) {
  const base = Math.min(900, 30 * 2 ** retry) + Math.floor(Math.random() * 10);
  return Math.max(base, retryAfter ?? 0);
}

async function setState(c: PoolClient, post: PostRow, to: PostState, reason: string, extra?: () => Promise<void>) {
  await transition(c, post.id, to, ACTOR, reason);
  if (to === "MISSED" || to === "FAILED") await q(`UPDATE occurrences SET state=$2, reason=$3, updated_at=now() WHERE post_id=$1`, [post.id, to === "MISSED" ? "MISSED" : "FAILED", reason], c);
  if (extra) await extra();
}

type GateCtx = { post: PostRow; rev: RevisionRow; workspaceTz: string; dailyCap: number };

/** All checks that must hold immediately before an external send. Returns a blocking reason or null. */
async function gate(c: PoolClient, post: PostRow, revisionId: string, now: Date): Promise<{ block: { to: PostState; reason: string } | null; ctx?: GateCtx }> {
  if (post.approved_revision_id !== revisionId || post.latest_revision_id !== revisionId) return { block: { to: "DRAFT", reason: "STALE_REVISION" } };
  const rev = await q1<RevisionRow>(`SELECT * FROM post_revisions WHERE id=$1 AND workspace_id=$2`, [revisionId, post.workspace_id], c);
  if (!rev || !rev.approved_at) return { block: { to: "BLOCKED", reason: "Revision is not approved" } };
  if (rev.author_connection_id !== post.connection_id) return { block: { to: "BLOCKED", reason: "AUTHOR_MISMATCH: approved content is bound to another connection" } };

  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`, [], c);
  if (stop?.value.stopped) return { block: { to: "BLOCKED", reason: "GLOBAL_STOP: all publishing is stopped" } };

  const ws = await q1<{ timezone: string; daily_post_cap: number; status: string }>(`SELECT timezone, daily_post_cap, status FROM workspaces WHERE id=$1`, [post.workspace_id], c);
  if (!ws || ws.status !== "ACTIVE") return { block: { to: "BLOCKED", reason: "Workspace inactive" } };

  if (post.scheduled_at) {
    const lateMin = (now.getTime() - post.scheduled_at.getTime()) / 60000;
    if (lateMin > env().SCHEDULE_GRACE_MINUTES) return { block: { to: "MISSED", reason: `Missed: ${Math.round(lateMin)} min past schedule (grace ${env().SCHEDULE_GRACE_MINUTES} min)` } };
  }

  if (post.campaign_id) {
    const camp = await q1<{ status: string; policy_version: number; authorized_policy_version: number | null; max_daily_posts: number }>(
      `SELECT status, policy_version, authorized_policy_version, max_daily_posts FROM campaigns WHERE id=$1 AND workspace_id=$2`,
      [post.campaign_id, post.workspace_id],
      c,
    );
    if (!camp || camp.status !== "ACTIVE") return { block: { to: "BLOCKED", reason: `CAMPAIGN_${camp?.status ?? "MISSING"}` } };
    if (camp.authorized_policy_version !== camp.policy_version) return { block: { to: "BLOCKED", reason: "CAMPAIGN_REAUTHORIZATION_REQUIRED" } };
    const sentToday = await q1<{ n: number }>(
      `SELECT count(*)::int n FROM posts p WHERE p.campaign_id=$1 AND p.id<>$2 AND p.status IN ('SENDING','PROVIDER_ACCEPTED','VERIFIED','NEEDS_RECONCILIATION')
         AND (p.scheduled_at AT TIME ZONE $3)::date = ($4::timestamptz AT TIME ZONE $3)::date`,
      [post.campaign_id, post.id, ws.timezone, now],
      c,
    );
    if ((sentToday?.n ?? 0) >= camp.max_daily_posts) return { block: { to: "BLOCKED", reason: "CAMPAIGN_DAILY_LIMIT" } };
    // Phase I: posts approved by an autonomous-publishing authorization are re-checked against it right before sending.
    const autoAuth = (post as PostRow & { auto_authorization_id?: string | null }).auto_authorization_id;
    if (autoAuth) {
      const { checkPost } = await import("./autopublish");
      const d = await checkPost(c as PoolClient, { id: post.campaign_id, workspace_id: post.workspace_id, connection_id: post.connection_id, timezone: ws.timezone },
        { id: post.id, connectionId: post.connection_id, caption: rev.caption, hashtags: rev.hashtags, destinationUrl: rev.destination_url, mediaAssetId: rev.media_asset_id, source: rev.source, generator: rev.generator as Record<string, unknown> }, post.scheduled_at ?? now, "send");
      if (!d.ok || d.authorizationId !== autoAuth) return { block: { to: "BLOCKED", reason: `AUTHORIZATION_CHECK_FAILED: ${d.ok ? "approved under a different authorization" : d.reason}` } };
    }
  }

  // A launch that is part of a shared mission waits with it: not started, paused, or no longer what was approved.
  const held = await (await import("@/joint/joint")).holdPost(c, post.workspace_id, post.id);
  if (held) return { block: { to: "BLOCKED", reason: held } };

  if (post.product_id) {
    const prod = await q1<{ facts_version: number; purchase_url: string | null; url_confirmed_at: Date | null; status: string }>(
      `SELECT facts_version, purchase_url, url_confirmed_at, status FROM products WHERE id=$1 AND workspace_id=$2`,
      [post.product_id, post.workspace_id],
      c,
    );
    if (!prod || prod.status !== "ACTIVE") return { block: { to: "BLOCKED", reason: "Product archived or missing" } };
    const factsVersion = Number((rev.generator as { factsVersion?: number }).factsVersion ?? prod.facts_version);
    if (factsVersion !== prod.facts_version) return { block: { to: "BLOCKED", reason: "PRODUCT_FACTS_CHANGED: re-approval required" } };
    if (rev.destination_url && (rev.destination_url !== prod.purchase_url || !prod.url_confirmed_at))
      return { block: { to: "BLOCKED", reason: "DESTINATION_URL_CHANGED_OR_UNCONFIRMED: re-approval required" } };
  }

  // Account-wide daily safety cap (workspace setting), counted in the workspace's local day.
  const acct = await q1<{ n: number }>(
    `SELECT ((SELECT count(*) FROM publications pb WHERE pb.connection_id=$1 AND pb.post_id<>$2
               AND (pb.accepted_at AT TIME ZONE $3)::date = ($4::timestamptz AT TIME ZONE $3)::date)
          + (SELECT count(*) FROM publish_attempts a JOIN posts p ON p.id=a.post_id
              WHERE p.connection_id=$1 AND a.post_id<>$2 AND a.state IN ('SENDING','UNKNOWN') AND p.status IN ('SENDING','NEEDS_RECONCILIATION')
               AND (a.started_at AT TIME ZONE $3)::date = ($4::timestamptz AT TIME ZONE $3)::date))::int AS n`,
    [post.connection_id, post.id, ws.timezone, now],
    c,
  );
  if ((acct?.n ?? 0) >= ws.daily_post_cap) return { block: { to: "BLOCKED", reason: "ACCOUNT_DAILY_SAFETY_CAP" } };

  if (rev.media_asset_id) {
    const a = await q1<{ validation_status: string; rights_confirmed: boolean; deleted_at: Date | null }>(
      `SELECT validation_status, rights_confirmed, deleted_at FROM assets WHERE id=$1 AND workspace_id=$2`,
      [rev.media_asset_id, post.workspace_id],
      c,
    );
    if (!a || a.deleted_at || a.validation_status !== "VALID" || !a.rights_confirmed) return { block: { to: "BLOCKED", reason: "Media asset no longer valid" } };
  }
  const extra = extraAssetIds(rev.platform_options);
  if (extra.length) {
    const ok = await q1<{ n: number }>(
      `SELECT count(*)::int n FROM assets WHERE workspace_id=$1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL AND validation_status='VALID' AND rights_confirmed`,
      [post.workspace_id, extra], c);
    if ((ok?.n ?? 0) !== new Set(extra).size) return { block: { to: "BLOCKED", reason: "A thumbnail or carousel item is no longer valid" } };
  }
  return { block: null, ctx: { post, rev, workspaceTz: ws.timezone, dailyCap: ws.daily_post_cap } };
}

function mapAuthError(e: unknown): { to: PostState; reason: string } {
  if (e instanceof AppError) {
    if (e.code === "REAUTH_REQUIRED") return { to: "REAUTH_REQUIRED", reason: e.message };
    return { to: "BLOCKED", reason: `${e.code}: ${e.message}` };
  }
  return { to: "BLOCKED", reason: "Connection check failed" };
}

async function retryLater(post: PostRow, revisionId: string, reason: string, delaySec: number, now: Date) {
  await tx(async (c) => {
    const p = (await q1<PostRow>(`SELECT * FROM posts WHERE id=$1 FOR UPDATE`, [post.id], c))!;
    if (p.retry_count >= MAX_SAFE_RETRIES) {
      await setState(c, p, "FAILED", `${reason} (gave up after ${MAX_SAFE_RETRIES} retries)`, () =>
        notify({ workspaceId: p.workspace_id, severity: "danger", kind: "publish_failed", message: `Publishing failed after retries: ${reason}`, entityType: "post", entityId: p.id }, c),
      );
      return;
    }
    await q(`UPDATE posts SET retry_count=retry_count+1 WHERE id=$1`, [p.id], c);
    await transition(c, p.id, "RETRY_WAIT", ACTOR, `${reason}; retry in ${delaySec}s`);
    // Keep the original schedule for grace computation; the retry runs at now+delay.
    await enqueue(c, "publish_post", { postId: p.id, revisionId }, { runAt: new Date(now.getTime() + delaySec * 1000), jobKey: `publish:${p.id}` });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Executes one publish intent. Safe to call concurrently or repeatedly for the same post:
 * only one caller can claim SENDING, and posts already sent/in-flight/ambiguous are skipped.
 */
export async function publishPost(payload: { postId: string; revisionId: string }, deps: PublishDeps = {}): Promise<PublishResult> {
  const now = deps.now ?? (() => new Date());
  const providerFor = deps.provider ?? getProvider;

  // ---- Phase 1: gate + QUEUED --------------------------------------------------------------
  const phase1 = await tx(async (c) => {
    const post = await q1<PostRow>(`SELECT * FROM posts WHERE id=$1 FOR UPDATE`, [payload.postId], c);
    if (!post) return { skip: "post not found" } as const;
    if (!["SCHEDULED", "QUEUED", "RETRY_WAIT", "RENDERING", "MEDIA_READY"].includes(post.status)) return { skip: `post is ${post.status}` } as const;
    if (post.approved_revision_id !== payload.revisionId) return { skip: "stale job for superseded revision" } as const;
    const g = await gate(c, post, payload.revisionId, now());
    if (g.block) {
      if (g.block.reason === "STALE_REVISION") return { skip: "stale revision" } as const;
      await setState(c, post, g.block.to, g.block.reason, async () => {
        if (g.block!.to === "MISSED")
          await notify({ workspaceId: post.workspace_id, severity: "warning", kind: "missed_schedule", message: `A scheduled post was missed and was not sent automatically: ${g.block!.reason}`, entityType: "post", entityId: post.id }, c);
        else await notify({ workspaceId: post.workspace_id, severity: "warning", kind: "publish_blocked", message: `A scheduled post was held: ${g.block!.reason}`, entityType: "post", entityId: post.id }, c);
      });
      return { state: g.block.to, reason: g.block.reason } as const;
    }
    if (post.status !== "QUEUED" && post.status !== "MEDIA_READY") await transition(c, post.id, "QUEUED", ACTOR);
    return { ctx: g.ctx! } as const;
  });
  if ("skip" in phase1) return { outcome: "skipped", reason: phase1.skip! };
  if ("state" in phase1) return { outcome: "state", state: phase1.state!, reason: phase1.reason! };
  const { post, rev } = phase1.ctx;

  // ---- Phase 2: authorization ---------------------------------------------------------------
  let auth: ConnectionAuth;
  let providerName: string;
  try {
    const a = await authForDispatch(post.workspace_id, post.connection_id, rev.author_urn);
    auth = a.auth;
    providerName = a.provider;
  } catch (e) {
    const m = mapAuthError(e);
    await tx((c) => setState(c, post, m.to, m.reason));
    return { outcome: "state", state: m.to, reason: m.reason };
  }
  if (providerName !== "mock" && !env().ALLOW_LIVE_PUBLISH) {
    const reason = "LIVE_PUBLISH_DISABLED: ALLOW_LIVE_PUBLISH=false on this server";
    await tx((c) => setState(c, post, "BLOCKED", reason));
    return { outcome: "state", state: "BLOCKED", reason };
  }
  const provider = providerFor(providerName);

  // ---- Phase 3: media (safe, retryable; no post is created until media is AVAILABLE) ----------
  let media: { kind: MediaKind; mediaUrn: string; altText?: string; title?: string } | undefined;
  if (rev.media_asset_id && !provider.getCapabilities().mediaInPublish) {
    const asset = (await q1<{ id: string; kind: string; storage_key: string; mime: string; byte_size: string }>(
      `SELECT id, kind, storage_key, mime, byte_size FROM assets WHERE id=$1 AND workspace_id=$2`,
      [rev.media_asset_id, post.workspace_id],
    ))!;
    const kind: MediaKind = asset.kind.includes("video") ? "video" : asset.kind === "rendered_document" ? "document" : "image";
    const caps = provider.getCapabilities();
    if ((kind === "video" && !caps.video) || (kind === "image" && !caps.image) || (kind === "document" && !caps.documents)) {
      const reason = `Provider does not support ${kind} posts for this app; text-only was NOT substituted`;
      await tx((c) => setState(c, post, "BLOCKED", reason));
      return { outcome: "state", state: "BLOCKED", reason };
    }
    await tx(async (c) => {
      const p = await q1<PostRow>(`SELECT * FROM posts WHERE id=$1 FOR UPDATE`, [post.id], c);
      if (p && p.status === "QUEUED") await transition(c, post.id, "RENDERING", ACTOR, "Uploading media to provider");
    });
    try {
      let pm = await q1<{ provider_media_urn: string; status: string }>(
        `SELECT provider_media_urn, status FROM provider_media WHERE asset_id=$1 AND connection_id=$2`,
        [asset.id, post.connection_id],
      );
      if (!pm || pm.status === "FAILED") {
        const receipt = await provider.uploadMedia({ auth, kind, filePath: assetPath(asset.storage_key), byteSize: Number(asset.byte_size), mime: asset.mime });
        await q(
          `INSERT INTO provider_media(workspace_id, asset_id, connection_id, provider_media_urn, status) VALUES ($1,$2,$3,$4,'PROCESSING')
           ON CONFLICT (asset_id, connection_id) DO UPDATE SET provider_media_urn=EXCLUDED.provider_media_urn, status='PROCESSING', updated_at=now()`,
          [post.workspace_id, asset.id, post.connection_id, receipt.mediaUrn],
        );
        pm = { provider_media_urn: receipt.mediaUrn, status: "PROCESSING" };
      }
      let status = pm.status;
      const attempts = deps.mediaPollAttempts ?? 10;
      for (let i = 0; status !== "AVAILABLE" && i < attempts; i++) {
        const s = await provider.getMediaStatus({ auth, kind, mediaUrn: pm.provider_media_urn });
        status = s.state;
        await q(`UPDATE provider_media SET status=$3, detail=$4, updated_at=now() WHERE asset_id=$1 AND connection_id=$2`, [asset.id, post.connection_id, s.state, s.detail ?? null]);
        if (s.state === "FAILED") {
          const reason = `Provider media processing failed: ${s.detail ?? "unknown"}`;
          await tx((c) => setState(c, post, "FAILED", reason));
          return { outcome: "state", state: "FAILED", reason };
        }
        if (s.state !== "AVAILABLE") await sleep(deps.mediaPollDelayMs ?? 3000);
      }
      if (status !== "AVAILABLE") {
        const waits = await q1<{ n: number }>(`SELECT count(*)::int n FROM post_transitions WHERE post_id=$1 AND reason LIKE 'MEDIA_PROCESSING%'`, [post.id]);
        if ((waits?.n ?? 0) >= MAX_MEDIA_WAITS) {
          await tx((c) => setState(c, post, "FAILED", "Media did not become available in time"));
          return { outcome: "state", state: "FAILED", reason: "media timeout" };
        }
        await tx(async (c) => {
          await transition(c, post.id, "RETRY_WAIT", ACTOR, "MEDIA_PROCESSING: waiting for provider");
          await enqueue(c, "publish_post", payload, { runAt: new Date(now().getTime() + 60_000), jobKey: `publish:${post.id}` });
        });
        return { outcome: "state", state: "RETRY_WAIT", reason: "media processing" };
      }
      const gen = rev.generator as { altText?: string; documentTitle?: string };
      media = { kind, mediaUrn: pm.provider_media_urn, altText: kind === "document" ? undefined : gen.altText,
        // LinkedIn document posts need a title; use the approved one, else the caption's first line.
        title: kind === "document" ? (gen.documentTitle || rev.caption.split("\n")[0]!).slice(0, 100) : undefined };
      await tx(async (c) => {
        const p = await q1<PostRow>(`SELECT * FROM posts WHERE id=$1 FOR UPDATE`, [post.id], c);
        if (p && ["RENDERING", "RETRY_WAIT", "QUEUED"].includes(p.status)) await transition(c, post.id, "MEDIA_READY", ACTOR);
      });
    } catch (e) {
      return handlePreSendError(e, post, payload.revisionId, now());
    }
  }

  // ---- Phase 4: claim the send (atomic, rechecks gates) --------------------------------------
  const claim = await tx(async (c) => {
    const p = await q1<PostRow>(`SELECT * FROM posts WHERE id=$1 FOR UPDATE`, [post.id], c);
    if (!p || !["QUEUED", "MEDIA_READY"].includes(p.status)) return { skip: `post is ${p?.status}` } as const;
    const g = await gate(c, p, payload.revisionId, now());
    if (g.block) {
      if (g.block.reason === "STALE_REVISION") return { skip: "stale revision" } as const;
      await setState(c, p, g.block.to, g.block.reason);
      return { state: g.block.to, reason: g.block.reason } as const;
    }
    const n = await q1<{ n: number }>(`SELECT COALESCE(MAX(attempt_no),0)+1 AS n FROM publish_attempts WHERE post_id=$1`, [p.id], c);
    const attempt = await q1<{ id: string }>(
      `INSERT INTO publish_attempts(post_id, workspace_id, revision_id, attempt_no, idempotency_key, state) VALUES ($1,$2,$3,$4,$5,'SENDING') RETURNING id`,
      [p.id, p.workspace_id, payload.revisionId, n!.n, `${p.id}:${payload.revisionId}:${n!.n}`],
      c,
    );
    await transition(c, p.id, "SENDING", ACTOR);
    return { attemptId: attempt!.id } as const;
  });
  if ("skip" in claim) return { outcome: "skipped", reason: claim.skip! };
  if ("state" in claim) return { outcome: "state", state: claim.state!, reason: claim.reason! };

  // ---- Phase 5: external send (no DB transaction held) ---------------------------------------
  if (deps.beforeSend) await deps.beforeSend();
  try {
    const opts = rev.platform_options ?? {};
    const files = provider.getCapabilities().mediaInPublish ? await localFiles(post.workspace_id, rev.media_asset_id, opts) : undefined;
    const receipt = await provider.publish({
      auth,
      revisionId: payload.revisionId,
      attemptId: claim.attemptId,
      commentary: provider.formatText ? provider.formatText(rev.caption, rev.hashtags, rev.destination_url, opts) : composeCommentary(rev.caption, rev.hashtags, rev.destination_url),
      media,
      platformOptions: opts,
      files,
    });
    const isMock = provider.getCapabilities().isMock;
    await tx(async (c) => {
      await q(
        `INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, permalink, accepted_at, evidence_level, is_mock)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now(), $10, $9) ON CONFLICT (post_id) DO NOTHING`,
        [post.workspace_id, post.id, post.connection_id, payload.revisionId, providerName, auth.authorUrn, receipt.providerPostId, receipt.permalink ?? null, isMock, receipt.readbackVerified ? "READBACK_VERIFIED" : "PROVIDER_ACCEPTED"],
        c,
      );
      await q(`UPDATE publish_attempts SET state='ACCEPTED', http_status=$2, provider_correlation=$3, completed_at=now() WHERE id=$1`, [claim.attemptId, receipt.httpStatus, receipt.correlationId ?? null], c);
      if (receipt.readbackVerified) await q(`UPDATE publications SET readback_verified_at=now() WHERE post_id=$1`, [post.id], c);
      await transition(c, post.id, "PROVIDER_ACCEPTED", ACTOR, `Provider returned ${receipt.providerPostId}${receipt.warnings?.length ? `; ${receipt.warnings.join("; ")}` : ""}`);
      await q(`UPDATE occurrences SET state='DONE', updated_at=now() WHERE post_id=$1`, [post.id], c);
      await audit({ workspaceId: post.workspace_id, actor: ACTOR, action: "post.provider_accepted", entityType: "post", entityId: post.id, metadata: { providerPostId: receipt.providerPostId, isMock } }, c);
      await notify({ workspaceId: post.workspace_id, severity: "success", kind: "published", message: `${isMock ? "[MOCK] " : ""}LinkedIn accepted the post (${receipt.providerPostId}).`, entityType: "post", entityId: post.id }, c);
    });
    return { outcome: "accepted", providerPostId: receipt.providerPostId };
  } catch (e) {
    return handleSendError(e, post, payload.revisionId, claim.attemptId, now());
  }
}

async function handlePreSendError(e: unknown, post: PostRow, revisionId: string, now: Date): Promise<PublishResult> {
  if (e instanceof ProviderError) {
    if (e.kind === "auth") {
      await markReauth(post.connection_id, e.message);
      await tx((c) => setState(c, post, "REAUTH_REQUIRED", e.message));
      return { outcome: "state", state: "REAUTH_REQUIRED", reason: e.message };
    }
    if (e.kind === "permission" || e.kind === "validation") {
      const to: PostState = e.kind === "permission" ? "BLOCKED" : "FAILED";
      const reason = `${e.message} (media step; text-only was NOT substituted)`;
      await tx((c) => setState(c, post, to, reason));
      return { outcome: "state", state: to, reason };
    }
    // Media upload is a pre-create step: rate limits, network and server errors are safe to retry.
    await retryLater(post, revisionId, `Media step: ${e.message}`, backoffSeconds(post.retry_count, e.retryAfterSec), now);
    return { outcome: "state", state: "RETRY_WAIT", reason: e.message };
  }
  log("error", "media step failed", { postId: post.id, err: (e as Error).message });
  await retryLater(post, revisionId, "Media step error", backoffSeconds(post.retry_count), now);
  return { outcome: "state", state: "RETRY_WAIT", reason: "media error" };
}

async function handleSendError(e: unknown, post: PostRow, revisionId: string, attemptId: string, now: Date): Promise<PublishResult> {
  const pe = e instanceof ProviderError ? e : new ProviderError("ambiguous", `Unexpected error during send: ${(e as Error)?.message}`);
  const finish = (state: string, c: PoolClient) =>
    q(`UPDATE publish_attempts SET state=$2, http_status=$3, error_code=$4, redacted_error=$5, provider_correlation=$6, completed_at=now() WHERE id=$1`, [attemptId, state, pe.httpStatus ?? null, pe.kind, pe.message.slice(0, 500), pe.correlationId ?? null], c);

  if (pe.kind === "rate_limited" || pe.kind === "not_sent") {
    await tx((c) => finish("RETRYABLE", c));
    await retryLater(post, revisionId, pe.message, backoffSeconds(post.retry_count, pe.retryAfterSec), now);
    return { outcome: "state", state: "RETRY_WAIT", reason: pe.message };
  }
  if (pe.kind === "auth") {
    await markReauth(post.connection_id, pe.message);
    await tx(async (c) => {
      await finish("REJECTED", c);
      await setState(c, post, "REAUTH_REQUIRED", pe.message);
    });
    return { outcome: "state", state: "REAUTH_REQUIRED", reason: pe.message };
  }
  if (pe.kind === "permission" || pe.kind === "validation") {
    const to: PostState = pe.kind === "permission" ? "BLOCKED" : "FAILED";
    await tx(async (c) => {
      await finish("REJECTED", c);
      await setState(c, post, to, pe.message, () =>
        notify({ workspaceId: post.workspace_id, severity: "danger", kind: "publish_failed", message: `LinkedIn rejected the post: ${pe.message}`, entityType: "post", entityId: post.id }, c),
      );
    });
    return { outcome: "state", state: to, reason: pe.message };
  }
  // ambiguous / server error on create: the post may exist. Never retry blindly.
  await tx(async (c) => {
    await finish("UNKNOWN", c);
    await transition(c, post.id, "NEEDS_RECONCILIATION", ACTOR, pe.message);
    await notify({ workspaceId: post.workspace_id, severity: "danger", kind: "ambiguous_delivery", message: "Delivery outcome unknown. Check your LinkedIn activity before doing anything; the post was not resent automatically.", entityType: "post", entityId: post.id }, c);
  });
  return { outcome: "state", state: "NEEDS_RECONCILIATION", reason: pe.message };
}

/** Maintenance: any SENDING older than the lease is an unknown outcome (e.g. worker crashed mid-send). */
export async function reconcileStaleSending(leaseMinutes = 5): Promise<number> {
  return tx(async (c) => {
    const stale = await q<{ id: string; workspace_id: string }>(
      `SELECT p.id, p.workspace_id FROM posts p WHERE p.status='SENDING' AND p.updated_at < now() - make_interval(mins => $1) FOR UPDATE SKIP LOCKED`,
      [leaseMinutes],
      c,
    );
    for (const p of stale) {
      await q(`UPDATE publish_attempts SET state='UNKNOWN', error_code='lease_expired', completed_at=now() WHERE post_id=$1 AND state='SENDING'`, [p.id], c);
      await transition(c, p.id, "NEEDS_RECONCILIATION", ACTOR, "Send lease expired (worker restart or crash during send)");
      await notify({ workspaceId: p.workspace_id, severity: "danger", kind: "ambiguous_delivery", message: "A send was interrupted. Check the platform before deciding; nothing was resent.", entityType: "post", entityId: p.id }, c);
    }
    return stale.length;
  });
}

/**
 * Owner published an approved post themselves (e.g. TikTok manual export) and records the link.
 * Evidence level OWNER_VERIFIED; the link must be on the post's platform.
 */
export async function recordManualPublication(workspaceId: string, postId: string, userId: string, link: string) {
  return tx(async (c) => {
    const post = await q1<PostRow>(`SELECT * FROM posts WHERE id=$1 AND workspace_id=$2 FOR UPDATE`, [postId, workspaceId], c);
    if (!post) throw new AppError("NOT_FOUND", "Post not found", 404);
    if (post.status !== "APPROVED" || !post.approved_revision_id || post.approved_revision_id !== post.latest_revision_id) throw new AppError("INVALID_STATE", "Only an approved, unscheduled post can be recorded as published manually", 409);
    const rev = await q1<{ platform_options: { mode?: string } }>(`SELECT platform_options FROM post_revisions WHERE id=$1`, [post.approved_revision_id], c);
    if (rev?.platform_options?.mode !== "manual") throw new AppError("INVALID_STATE", "This post is not set to manual publishing", 409);
    const conn = await q1<{ provider: string; author_urn: string }>(`SELECT provider, author_urn FROM social_connections WHERE id=$1`, [post.connection_id], c);
    let permalink: string;
    try {
      permalink = checkPermalink(conn!.provider, link);
    } catch (e) {
      throw new AppError("BAD_PERMALINK", (e as Error).message, 422);
    }
    const vid = /\/video\/(\d+)/.exec(permalink)?.[1];
    await q(`INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, permalink, accepted_at, evidence_level, owner_verified_at, is_mock)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now(), 'OWNER_VERIFIED', now(), false) ON CONFLICT (post_id) DO NOTHING`,
      [workspaceId, post.id, post.connection_id, post.approved_revision_id, conn!.provider, conn!.author_urn, vid ?? `owner-confirmed:${post.id}`, permalink], c);
    await transition(c, post.id, "VERIFIED", `user:${userId}`, `Owner published it manually on ${PLATFORM_NAME[conn!.provider] ?? conn!.provider}`);
    await audit({ workspaceId, actor: `user:${userId}`, action: "post.manual_published", entityType: "post", entityId: post.id, metadata: { permalink } }, c);
  });
}

/** Owner resolution of an ambiguous send. */
export async function resolveReconciliation(
  workspaceId: string,
  postId: string,
  userId: string,
  resolution: { found: true; providerPostId?: string; permalink?: string } | { found: false; confirmDuplicateRisk: boolean },
) {
  return tx(async (c) => {
    const post = await q1<PostRow>(`SELECT * FROM posts WHERE id=$1 AND workspace_id=$2 FOR UPDATE`, [postId, workspaceId], c);
    if (!post) throw new AppError("NOT_FOUND", "Post not found", 404);
    if (post.status !== "NEEDS_RECONCILIATION") throw new AppError("INVALID_STATE", `Post is ${post.status}`, 409);
    const actor = `user:${userId}`;
    if (resolution.found) {
      const conn = await q1<{ provider: string; author_urn: string }>(`SELECT provider, author_urn FROM social_connections WHERE id=$1`, [post.connection_id], c);
      const pid = resolution.providerPostId?.trim() || `owner-confirmed:${post.id}`;
      let permalink: string | null = null;
      if (resolution.permalink) {
        try {
          permalink = checkPermalink(conn!.provider, resolution.permalink);
        } catch (e) {
          throw new AppError("BAD_PERMALINK", (e as Error).message, 422);
        }
      }
      await q(
        `INSERT INTO publications(workspace_id, post_id, connection_id, revision_id, provider, author_urn, provider_post_id, permalink, accepted_at, evidence_level, owner_verified_at, is_mock)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now(), 'OWNER_VERIFIED', now(), $9) ON CONFLICT (post_id) DO NOTHING`,
        [workspaceId, post.id, post.connection_id, post.approved_revision_id, conn!.provider, conn!.author_urn, pid, permalink, conn!.provider === "mock"],
        c,
      );
      await transition(c, post.id, "VERIFIED", actor, `Owner confirmed the post exists on ${PLATFORM_NAME[conn!.provider] ?? conn!.provider}`);
      await q(`UPDATE occurrences SET state='DONE', updated_at=now() WHERE post_id=$1`, [post.id], c);
    } else {
      if (!resolution.confirmDuplicateRisk) throw new AppError("CONFIRM_DUPLICATE_RISK", "Confirm you checked the platform and accept the duplicate risk before resending", 422);
      await q(`UPDATE posts SET scheduled_at=now(), retry_count=0 WHERE id=$1`, [post.id], c);
      await transition(c, post.id, "SCHEDULED", actor, "Owner confirmed not published; manual resend with duplicate-risk acknowledgement");
      await enqueue(c, "publish_post", { postId: post.id, revisionId: post.approved_revision_id }, { jobKey: `publish:${post.id}` });
    }
    await audit({ workspaceId, actor, action: "post.reconcile", entityType: "post", entityId: post.id, metadata: { found: resolution.found } }, c);
  });
}

/** Owner confirms they saw the published post on the correct profile. */
export async function ownerVerifyPublication(workspaceId: string, postId: string, userId: string) {
  return tx(async (c) => {
    const pub = await q1<{ id: string }>(`SELECT id FROM publications WHERE post_id=$1 AND workspace_id=$2 FOR UPDATE`, [postId, workspaceId], c);
    if (!pub) throw new AppError("NOT_FOUND", "Publication not found", 404);
    await q(`UPDATE publications SET evidence_level='OWNER_VERIFIED', owner_verified_at=now() WHERE id=$1`, [pub.id], c);
    const p = await q1<{ status: string }>(`SELECT status FROM posts WHERE id=$1 FOR UPDATE`, [postId], c);
    if (p?.status === "PROVIDER_ACCEPTED") await transition(c, postId, "VERIFIED", `user:${userId}`, "Owner verified the post on LinkedIn");
    await audit({ workspaceId, actor: `user:${userId}`, action: "publication.owner_verify", entityType: "post", entityId: postId }, c);
  });
}


/** Asset ids referenced by platform options (thumbnail, carousel items). */
export function extraAssetIds(opts: Record<string, unknown> | null | undefined): string[] {
  const o = (opts ?? {}) as { thumbnailAssetId?: string; carouselAssetIds?: string[] };
  return [...(o.thumbnailAssetId ? [o.thumbnailAssetId] : []), ...(Array.isArray(o.carouselAssetIds) ? o.carouselAssetIds : [])].filter((x) => typeof x === "string");
}

async function localFiles(workspaceId: string, mainId: string | null, opts: Record<string, unknown>) {
  const o = opts as { thumbnailAssetId?: string; carouselAssetIds?: string[] };
  const load = async (id: string): Promise<LocalFile> => {
    const a = (await q1<{ id: string; storage_key: string; mime: string; byte_size: string; kind: string; width: number | null; height: number | null; duration_ms: number | null }>(
      `SELECT id, storage_key, mime, byte_size, kind, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]))!;
    return { assetId: a.id, path: assetPath(a.storage_key), mime: a.mime, byteSize: Number(a.byte_size), kind: a.kind, width: a.width, height: a.height, durationMs: a.duration_ms };
  };
  return {
    main: mainId ? await load(mainId) : undefined,
    thumbnail: o.thumbnailAssetId ? await load(o.thumbnailAssetId) : undefined,
    items: Array.isArray(o.carouselAssetIds) ? await Promise.all(o.carouselAssetIds.map(load)) : undefined,
  };
}
