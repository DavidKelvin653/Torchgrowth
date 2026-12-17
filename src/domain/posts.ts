import type { PoolClient } from "pg";
import { q, q1, type Queryable } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { canTransition, PRE_SEND_STATES, type PostState } from "./states";
import { enqueue, removeJob } from "./queue";

export type PostRow = {
  id: string;
  workspace_id: string;
  connection_id: string;
  product_id: string | null;
  campaign_id: string | null;
  latest_revision_id: string | null;
  approved_revision_id: string | null;
  status: PostState;
  status_reason: string | null;
  scheduled_at: Date | null;
  retry_count: number;
  created_at: Date;
  updated_at: Date;
};

export type RevisionRow = {
  id: string;
  post_id: string;
  workspace_id: string;
  revision_no: number;
  caption: string;
  hashtags: string[];
  media_asset_id: string | null;
  destination_url: string | null;
  author_connection_id: string;
  author_urn: string;
  content_hash: string;
  source: "manual" | "template" | "ai";
  generator: Record<string, unknown>;
  platform_options: Record<string, unknown>;
  created_at: Date;
  approved_at: Date | null;
  approved_by: string | null;
};

export type RevisionInput = {
  caption: string;
  hashtags: string[];
  mediaAssetId: string | null;
  destinationUrl: string | null;
  source: "manual" | "template" | "ai";
  generator?: Record<string, unknown>;
  platformOptions?: Record<string, unknown>;
};

export function contentHash(i: { caption: string; hashtags: string[]; mediaAssetId: string | null; destinationUrl: string | null; authorUrn: string; platformOptions?: Record<string, unknown> }) {
  const base = [i.caption.normalize("NFC"), i.hashtags, i.mediaAssetId, i.destinationUrl, i.authorUrn];
  // Platform options are hashed only when present, so pre-existing LinkedIn hashes are unchanged.
  return sha256Hex(JSON.stringify(i.platformOptions && Object.keys(i.platformOptions).length ? [...base, sortKeys(i.platformOptions)] : base));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}

export async function transition(c: Queryable, postId: string, to: PostState, actor: string, reason?: string, expectFrom?: PostState[]) {
  const cur = await q1<{ status: PostState }>(`SELECT status FROM posts WHERE id=$1 FOR UPDATE`, [postId], c);
  if (!cur) throw notFound("Post");
  if (expectFrom && !expectFrom.includes(cur.status)) throw conflict("INVALID_STATE", `Post is ${cur.status}`);
  if (cur.status !== to && !canTransition(cur.status, to)) throw conflict("INVALID_TRANSITION", `Cannot move post from ${cur.status} to ${to}`);
  await q(`UPDATE posts SET status=$2, status_reason=$3, updated_at=now() WHERE id=$1`, [postId, to, reason ?? null], c);
  await q(`INSERT INTO post_transitions(post_id, from_state, to_state, reason, actor) VALUES ($1,$2,$3,$4,$5)`, [postId, cur.status, to, reason ?? null, actor], c);
}

async function loadConnectionForWorkspace(c: Queryable, workspaceId: string, connectionId: string) {
  const conn = await q1<{ id: string; author_urn: string; status: string }>(
    `SELECT id, author_urn, status FROM social_connections WHERE workspace_id=$1 AND id=$2`,
    [workspaceId, connectionId],
    c,
  );
  if (!conn) throw notFound("Connected account");
  return conn;
}

async function assertAssetUsable(c: Queryable, workspaceId: string, assetId: string | null) {
  if (!assetId) return;
  const a = await q1<{ validation_status: string; rights_confirmed: boolean; deleted_at: Date | null }>(
    `SELECT validation_status, rights_confirmed, deleted_at FROM assets WHERE workspace_id=$1 AND id=$2`,
    [workspaceId, assetId],
    c,
  );
  if (!a || a.deleted_at) throw notFound("Media asset");
  if (a.validation_status !== "VALID") throw new AppError("ASSET_NOT_VALID", "Media asset has not passed validation", 422);
  if (!a.rights_confirmed) throw new AppError("ASSET_RIGHTS_UNCONFIRMED", "Confirm you hold the rights to this media before using it", 422);
}

export async function createPost(
  c: PoolClient,
  args: { workspaceId: string; connectionId: string; productId: string | null; campaignId?: string | null; userId: string | null; revision: RevisionInput; actor: string },
): Promise<{ post: PostRow; revision: RevisionRow }> {
  const conn = await loadConnectionForWorkspace(c, args.workspaceId, args.connectionId);
  if (args.productId) {
    const p = await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=$2`, [args.workspaceId, args.productId], c);
    if (!p) throw notFound("Product");
  }
  await assertAssetUsable(c, args.workspaceId, args.revision.mediaAssetId);
  const post = (await q1<PostRow>(
    `INSERT INTO posts(workspace_id, connection_id, product_id, campaign_id, status, created_by) VALUES ($1,$2,$3,$4,'DRAFT',$5) RETURNING *`,
    [args.workspaceId, args.connectionId, args.productId, args.campaignId ?? null, args.userId],
    c,
  ))!;
  await q(`INSERT INTO post_transitions(post_id, from_state, to_state, actor) VALUES ($1,NULL,'DRAFT',$2)`, [post.id, args.actor], c);
  const revision = await insertRevision(c, post, conn.id, conn.author_urn, args.revision, args.userId);
  await audit({ workspaceId: args.workspaceId, actor: args.actor, action: "post.create", entityType: "post", entityId: post.id }, c);
  return { post: { ...post, latest_revision_id: revision.id }, revision };
}

async function insertRevision(c: Queryable, post: PostRow, connectionId: string, authorUrn: string, r: RevisionInput, userId: string | null) {
  const next = await q1<{ n: number }>(`SELECT COALESCE(MAX(revision_no),0)+1 AS n FROM post_revisions WHERE post_id=$1`, [post.id], c);
  const hash = contentHash({ caption: r.caption, hashtags: r.hashtags, mediaAssetId: r.mediaAssetId, destinationUrl: r.destinationUrl, authorUrn, platformOptions: r.platformOptions });
  const rev = (await q1<RevisionRow>(
    `INSERT INTO post_revisions(post_id, workspace_id, revision_no, caption, hashtags, media_asset_id, destination_url,
        author_connection_id, author_urn, content_hash, source, generator, created_by, platform_options)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [post.id, post.workspace_id, next!.n, r.caption, r.hashtags, r.mediaAssetId, r.destinationUrl, connectionId, authorUrn, hash, r.source, JSON.stringify(r.generator ?? {}), userId, JSON.stringify(r.platformOptions ?? {})],
    c,
  ))!;
  await q(`UPDATE posts SET latest_revision_id=$2, updated_at=now() WHERE id=$1`, [post.id, rev.id], c);
  return rev;
}

/** Editing creates a new immutable revision and invalidates any previous approval and pending job. */
export async function editPost(c: PoolClient, workspaceId: string, postId: string, r: RevisionInput, userId: string) {
  const post = await q1<PostRow>(`SELECT * FROM posts WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, postId], c);
  if (!post) throw notFound("Post");
  if (!PRE_SEND_STATES.includes(post.status)) throw conflict("NOT_EDITABLE", `A post in state ${post.status} cannot be edited`);
  await assertAssetUsable(c, workspaceId, r.mediaAssetId);
  const conn = await loadConnectionForWorkspace(c, workspaceId, post.connection_id);
  const rev = await insertRevision(c, post, conn.id, conn.author_urn, r, userId);
  await q(`UPDATE posts SET approved_revision_id=NULL WHERE id=$1`, [postId], c);
  await removeJob(c, `publish:${postId}`);
  if (post.status !== "DRAFT") await transition(c, postId, "DRAFT", `user:${userId}`, "Edited; approval invalidated");
  await audit({ workspaceId, actor: `user:${userId}`, action: "post.edit", entityType: "post", entityId: postId, metadata: { revision: rev.revision_no } }, c);
  return rev;
}

export async function approvePost(c: PoolClient, workspaceId: string, postId: string, approver: string, expectedRevisionId?: string) {
  const post = await q1<PostRow>(`SELECT * FROM posts WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, postId], c);
  if (!post || !post.latest_revision_id) throw notFound("Post");
  if (expectedRevisionId && expectedRevisionId !== post.latest_revision_id)
    throw conflict("STALE_REVISION", "The post changed since you reviewed it. Review the latest version.");
  if (!["DRAFT", "AWAITING_APPROVAL"].includes(post.status)) throw conflict("INVALID_STATE", `Post is ${post.status}`);
  const rev = await q1<RevisionRow>(`SELECT * FROM post_revisions WHERE id=$1`, [post.latest_revision_id], c);
  await assertAssetUsable(c, workspaceId, rev!.media_asset_id);
  await q(`UPDATE post_revisions SET approved_at=now(), approved_by=$2 WHERE id=$1 AND approved_at IS NULL`, [rev!.id, approver], c);
  await q(`UPDATE posts SET approved_revision_id=$2 WHERE id=$1`, [postId, rev!.id], c);
  await transition(c, postId, "APPROVED", approver);
  await audit({ workspaceId, actor: approver, action: "post.approve", entityType: "post", entityId: postId, metadata: { revisionId: rev!.id, contentHash: rev!.content_hash } }, c);
}

/** Schedules (or publishes now, when at <= now) an approved post via a durable job. */
export async function schedulePost(c: PoolClient, workspaceId: string, postId: string, at: Date, actor: string) {
  const post = await q1<PostRow>(`SELECT * FROM posts WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, postId], c);
  if (!post) throw notFound("Post");
  if (!post.approved_revision_id || post.approved_revision_id !== post.latest_revision_id)
    throw conflict("NOT_APPROVED", "Approve the latest revision before scheduling");
  if (!["APPROVED", "SCHEDULED", "FAILED", "BLOCKED", "REAUTH_REQUIRED", "MISSED"].includes(post.status))
    throw conflict("INVALID_STATE", `Post is ${post.status}`);
  const mode = await q1<{ mode: string | null }>(`SELECT platform_options->>'mode' mode FROM post_revisions WHERE id=$1`, [post.approved_revision_id], c);
  if (mode?.mode === "manual") throw conflict("MANUAL_PUBLISHING", "This post is set to manual export: publish it in the platform's app and record the link instead of scheduling it");
  await q(`UPDATE posts SET scheduled_at=$2, retry_count=0 WHERE id=$1`, [postId, at], c);
  await transition(c, postId, "SCHEDULED", actor, `Scheduled for ${at.toISOString()}`);
  await enqueue(c, "publish_post", { postId, revisionId: post.approved_revision_id }, { runAt: at, jobKey: `publish:${postId}` });
  await audit({ workspaceId, actor, action: "post.schedule", entityType: "post", entityId: postId, metadata: { at: at.toISOString() } }, c);
}

export async function cancelPost(c: PoolClient, workspaceId: string, postId: string, actor: string) {
  const post = await q1<PostRow>(`SELECT * FROM posts WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, postId], c);
  if (!post) throw notFound("Post");
  if (post.status === "SENDING")
    throw conflict("IN_FLIGHT", "This post is being sent right now. The request may already have reached LinkedIn and cannot be recalled.");
  if (!PRE_SEND_STATES.includes(post.status)) throw conflict("INVALID_STATE", `A ${post.status} post cannot be cancelled. Deleting a LinkedIn post must be done on LinkedIn.`);
  await removeJob(c, `publish:${postId}`);
  await transition(c, postId, "CANCELLED", actor);
  await q(`UPDATE occurrences SET state='CANCELLED', updated_at=now() WHERE post_id=$1`, [postId], c);
  await audit({ workspaceId, actor, action: "post.cancel", entityType: "post", entityId: postId }, c);
}
