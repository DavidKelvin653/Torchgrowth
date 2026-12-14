import { q, q1 } from "./db";

export async function calendarItems(workspaceId: string, from: Date, to: Date) {
  const posts = await q<{ id: string; status: string; scheduled_at: Date; caption: string; campaign_name: string | null; account: string | null; is_mock: boolean; media_asset_id: string | null }>(
    `SELECT p.id, p.status, COALESCE(p.scheduled_at, pb.accepted_at) AS scheduled_at, r.caption, c.name AS campaign_name, sc.display_name AS account, sc.provider='mock' AS is_mock, r.media_asset_id
       FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections sc ON sc.id=p.connection_id
       LEFT JOIN campaigns c ON c.id=p.campaign_id LEFT JOIN publications pb ON pb.post_id=p.id
      WHERE p.workspace_id=$1 AND COALESCE(p.scheduled_at, pb.accepted_at) >= $2 AND COALESCE(p.scheduled_at, pb.accepted_at) < $3 AND p.status <> 'CANCELLED'
      ORDER BY 3`,
    [workspaceId, from, to],
  );
  const planned = await q<{ id: string; scheduled_at: Date; campaign_name: string; state: string }>(
    `SELECT o.id, o.scheduled_at, c.name AS campaign_name, o.state FROM occurrences o JOIN campaigns c ON c.id=o.campaign_id
      WHERE o.workspace_id=$1 AND o.post_id IS NULL AND o.state IN ('PLANNED','PREPARING','FAILED','MISSED') AND o.scheduled_at >= $2 AND o.scheduled_at < $3 ORDER BY o.scheduled_at`,
    [workspaceId, from, to],
  );
  return { posts, planned };
}

export async function publications(workspaceId: string, limit = 100) {
  return q<{ post_id: string; provider_post_id: string; permalink: string | null; accepted_at: Date; evidence_level: string; is_mock: boolean; author_urn: string; display_name: string | null; caption: string; content_hash: string; approved_by: string | null; media_asset_id: string | null; campaign_name: string | null; status: string }>(
    `SELECT pb.post_id, pb.provider_post_id, pb.permalink, pb.accepted_at, pb.evidence_level, pb.is_mock, pb.author_urn, sc.display_name,
            r.caption, r.content_hash, r.approved_by, r.media_asset_id, c.name AS campaign_name, p.status
       FROM publications pb JOIN posts p ON p.id=pb.post_id JOIN post_revisions r ON r.id=pb.revision_id
       JOIN social_connections sc ON sc.id=pb.connection_id LEFT JOIN campaigns c ON c.id=p.campaign_id
      WHERE pb.workspace_id=$1 ORDER BY pb.accepted_at DESC LIMIT $2`,
    [workspaceId, limit],
  );
}

/** Operational metrics from the local database only (not LinkedIn analytics). */
export async function operationalStats(workspaceId: string, sinceDays = 30) {
  const counts = await q<{ status: string; n: number }>(`SELECT status, count(*)::int n FROM posts WHERE workspace_id=$1 GROUP BY status`, [workspaceId]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>;
  const published = await q1<{ n: number; real: number }>(
    `SELECT count(*)::int n, count(*) FILTER (WHERE NOT is_mock)::int real FROM publications WHERE workspace_id=$1 AND accepted_at > now() - make_interval(days => $2)`,
    [workspaceId, sinceDays],
  );
  const next = await q1<{ id: string; scheduled_at: Date; caption: string }>(
    `SELECT p.id, p.scheduled_at, r.caption FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND p.status IN ('SCHEDULED','RETRY_WAIT') AND p.scheduled_at IS NOT NULL ORDER BY p.scheduled_at LIMIT 1`,
    [workspaceId],
  );
  const nextPlanned = await q1<{ scheduled_at: Date; name: string }>(
    `SELECT o.scheduled_at, c.name FROM occurrences o JOIN campaigns c ON c.id=o.campaign_id WHERE o.workspace_id=$1 AND o.state IN ('PLANNED','AWAITING_APPROVAL','SCHEDULED') AND o.scheduled_at > now() ORDER BY o.scheduled_at LIMIT 1`,
    [workspaceId],
  );
  const lastSuccess = await q1<{ accepted_at: Date; post_id: string; is_mock: boolean }>(`SELECT accepted_at, post_id, is_mock FROM publications WHERE workspace_id=$1 ORDER BY accepted_at DESC LIMIT 1`, [workspaceId]);
  const lastFailure = await q1<{ at: Date; post_id: string; to_state: string; reason: string | null }>(
    `SELECT t.at, t.post_id, t.to_state, t.reason FROM post_transitions t JOIN posts p ON p.id=t.post_id WHERE p.workspace_id=$1 AND t.to_state IN ('FAILED','NEEDS_RECONCILIATION','REAUTH_REQUIRED','BLOCKED','MISSED') ORDER BY t.at DESC LIMIT 1`,
    [workspaceId],
  );
  const attention = await q1<{ n: number }>(`SELECT count(*)::int n FROM social_connections WHERE workspace_id=$1 AND status IN ('REAUTH_REQUIRED','ACCOUNT_MISMATCH','PENDING_CONFIRMATION')`, [workspaceId]);
  const activeCampaigns = await q1<{ n: number }>(`SELECT count(*)::int n FROM campaigns WHERE workspace_id=$1 AND status='ACTIVE'`, [workspaceId]);
  const daily = await q<{ day: string; n: number }>(
    `SELECT to_char(date_trunc('day', accepted_at), 'YYYY-MM-DD') AS day, count(*)::int n FROM publications WHERE workspace_id=$1 AND accepted_at > now() - make_interval(days => $2) GROUP BY 1 ORDER BY 1`,
    [workspaceId, sinceDays],
  );
  return {
    drafts: (byStatus.DRAFT ?? 0) + (byStatus.AWAITING_APPROVAL ?? 0) + (byStatus.APPROVED ?? 0),
    awaitingApproval: byStatus.AWAITING_APPROVAL ?? 0,
    scheduled: (byStatus.SCHEDULED ?? 0) + (byStatus.QUEUED ?? 0) + (byStatus.RETRY_WAIT ?? 0) + (byStatus.MEDIA_READY ?? 0) + (byStatus.RENDERING ?? 0),
    published: published?.n ?? 0,
    publishedReal: published?.real ?? 0,
    failed: (byStatus.FAILED ?? 0) + (byStatus.BLOCKED ?? 0) + (byStatus.REAUTH_REQUIRED ?? 0) + (byStatus.MISSED ?? 0),
    needsReconciliation: byStatus.NEEDS_RECONCILIATION ?? 0,
    byStatus, next, nextPlanned, lastSuccess, lastFailure, accountsNeedingAttention: attention?.n ?? 0, activeCampaigns: activeCampaigns?.n ?? 0, daily, sinceDays,
  };
}
