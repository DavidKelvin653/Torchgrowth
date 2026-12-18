import { DateTime } from "luxon";
import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { log } from "@/lib/log";
import { getProvider } from "@/providers/registry";
import { scopeAliases } from "@/providers/oauth";
import { ProviderError, type PostMetrics, type PublishingProvider } from "@/providers/types";
import { authForDispatch, markReauth } from "./connections";

export const ANALYTICS_SCOPE = "r_member_postAnalytics";
/** Permission each platform needs before metrics are read automatically. */
export const ANALYTICS_SCOPES: Record<string, string> = {
  linkedin: ANALYTICS_SCOPE,
  youtube: "https://www.googleapis.com/auth/yt-analytics.readonly",
  instagram: "instagram_business_manage_insights",
  facebook: "read_insights",
  tiktok: "video.list",
};
const BUCKETS = [
  { key: "7d", hours: 168 },
  { key: "72h", hours: 72 },
  { key: "24h", hours: 24 },
  { key: "1h", hours: 1 },
] as const;

/**
 * Collects provider metrics for recent real publications on connections that were granted the
 * analytics scope. One snapshot per due bucket (the latest due bucket only; earlier missed ones are
 * skipped rather than back-dated). Returns counts; never fabricates values.
 */
export async function collectMetrics(deps: { now?: Date; provider?: (name: string) => PublishingProvider; workspaceId?: string } = {}) {
  const now = deps.now ?? new Date();
  const providerFor = deps.provider ?? getProvider;
  const pubs = await q<{ post_id: string; workspace_id: string; connection_id: string; author_urn: string; provider: string; provider_post_id: string; accepted_at: Date; have: string[] }>(
    `SELECT pb.post_id, pb.workspace_id, pb.connection_id, pb.author_urn, pb.provider, pb.provider_post_id, pb.accepted_at,
            COALESCE(array_agg(m.bucket) FILTER (WHERE m.bucket IS NOT NULL), '{}') AS have
       FROM publications pb JOIN social_connections sc ON sc.id = pb.connection_id
       LEFT JOIN post_metrics m ON m.post_id = pb.post_id AND m.source = 'provider_api'
      WHERE NOT pb.is_mock AND sc.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM jsonb_each($1::jsonb) s, jsonb_array_elements_text(s.value) v WHERE s.key = sc.provider AND v = ANY(sc.scopes))
        AND pb.provider_post_id NOT LIKE 'owner-confirmed:%' AND ($3::uuid IS NULL OR pb.workspace_id = $3)
        AND pb.accepted_at > $2::timestamptz - interval '8 days' AND pb.accepted_at < $2::timestamptz - interval '1 hour'
      GROUP BY pb.post_id, pb.workspace_id, pb.connection_id, pb.author_urn, pb.provider, pb.provider_post_id, pb.accepted_at
      ORDER BY pb.accepted_at`,
    [JSON.stringify(Object.fromEntries(Object.entries(ANALYTICS_SCOPES).map(([k, v]) => [k, scopeAliases(v)]))), now, deps.workspaceId ?? null],
  );
  let collected = 0;
  const blocked = new Set<string>();
  for (const p of pubs) {
    if (blocked.has(p.connection_id)) continue;
    const ageH = (now.getTime() - p.accepted_at.getTime()) / 3600_000;
    const due = BUCKETS.find((b) => ageH >= b.hours);
    if (!due || p.have.includes(due.key)) continue;
    try {
      const { auth, provider } = await authForDispatch(p.workspace_id, p.connection_id, p.author_urn);
      const prov = providerFor(provider);
      if (!prov.fetchPostMetrics || !prov.getCapabilities().analytics) continue;
      const m = (await prov.fetchPostMetrics(auth, p.provider_post_id)) as PostMetrics & Partial<{ views: number | null; saves: number | null; avgViewDurationS: number | null; avgViewPct: number | null; watchMinutes: number | null }>;
      await q(
        `INSERT INTO post_metrics(workspace_id, post_id, source, bucket, impressions, members_reached, reactions, comments, reshares, clicks, views, saves, avg_view_duration_s, avg_view_pct, watch_minutes)
         VALUES ($1,$2,'provider_api',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (post_id, bucket) WHERE bucket IS NOT NULL DO NOTHING`,
        [p.workspace_id, p.post_id, due.key, m.impressions, m.membersReached, m.reactions, m.comments, m.reshares, m.clicks, m.views ?? null, m.saves ?? null, m.avgViewDurationS ?? null, m.avgViewPct ?? null, m.watchMinutes ?? null],
      );
      collected++;
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "auth") {
        await markReauth(p.connection_id, `${p.provider === "linkedin" ? "LinkedIn" : p.provider === "youtube" ? "YouTube" : p.provider === "instagram" ? "Instagram" : p.provider} rejected the token while reading analytics`);
        blocked.add(p.connection_id);
      } else if (e instanceof ProviderError && e.kind === "permission") {
        await q(`UPDATE social_connections SET last_check_detail='Analytics permission not available for this app (403)' WHERE id=$1`, [p.connection_id]);
        blocked.add(p.connection_id);
      } else if (e instanceof ProviderError && e.kind === "rate_limited") {
        break;
      } else if (e instanceof AppError) {
        blocked.add(p.connection_id);
      } else {
        log("warn", "metrics collection failed", { postId: p.post_id, err: (e as Error).message });
      }
    }
  }
  return { candidates: pubs.length, collected };
}

/** Metrics the owner copies from LinkedIn's own post analytics view. Stored and labelled as owner-entered. */
export async function recordOwnerMetrics(workspaceId: string, postId: string, userId: string, m: PostMetrics) {
  const pub = await q1(`SELECT 1 FROM publications WHERE workspace_id=$1 AND post_id=$2`, [workspaceId, postId]);
  if (!pub) throw notFound("Published post");
  if (Object.values(m).every((v) => v === null)) throw new AppError("NO_METRICS", "Enter at least one figure", 422);
  await q(
    `INSERT INTO post_metrics(workspace_id, post_id, source, impressions, members_reached, reactions, comments, reshares, clicks, entered_by)
     VALUES ($1,$2,'owner_entered',$3,$4,$5,$6,$7,$8,$9)`,
    [workspaceId, postId, m.impressions, m.membersReached, m.reactions, m.comments, m.reshares, m.clicks, userId],
  );
  await audit({ workspaceId, actor: `user:${userId}`, action: "metrics.owner_entered", entityType: "post", entityId: postId });
}

export type PostPerformance = {
  postId: string; acceptedAt: Date; caption: string; angle: string | null; templateId: string | null; mediaKind: string | null;
  source: "provider_api" | "owner_entered"; capturedAt: Date; impressions: number | null; reactions: number | null; comments: number | null;
  reshares: number | null; clicks: number | null; membersReached: number | null; engagementRate: number | null; isMock: boolean;
  provider: string; views: number | null; saves: number | null; avgViewPct: number | null; avgViewDurationS: number | null;
  /** The denominator used for the engagement rate: impressions, else views, else reach. */
  exposure: number | null;
};

/** Latest real metrics per published post (provider snapshot preferred over owner entry when newer or equal). */
export async function postPerformance(workspaceId: string, days = 90): Promise<PostPerformance[]> {
  const rows = await q<{ post_id: string; accepted_at: Date; caption: string; generator: { angle?: string; templateId?: string }; media_kind: string | null; source: "provider_api" | "owner_entered"; captured_at: Date;
    impressions: number | null; reactions: number | null; comments: number | null; reshares: number | null; clicks: number | null; members_reached: number | null; is_mock: boolean;
    provider: string; views: number | null; saves: number | null; avg_view_pct: string | null; avg_view_duration_s: string | null }>(
    `SELECT DISTINCT ON (pb.post_id) pb.post_id, pb.accepted_at, r.caption, r.generator, a.kind AS media_kind, m.source, m.captured_at,
            m.impressions, m.reactions, m.comments, m.reshares, m.clicks, m.members_reached, pb.is_mock, pb.provider, m.views, m.saves, m.avg_view_pct, m.avg_view_duration_s
       FROM publications pb JOIN post_revisions r ON r.id = pb.revision_id
       JOIN post_metrics m ON m.post_id = pb.post_id LEFT JOIN assets a ON a.id = r.media_asset_id
      WHERE pb.workspace_id = $1 AND pb.accepted_at > now() - make_interval(days => $2)
      ORDER BY pb.post_id, m.captured_at DESC`,
    [workspaceId, days],
  );
  return rows
    .map((r) => {
      const eng = (r.reactions ?? 0) + (r.comments ?? 0) + (r.reshares ?? 0) + (r.saves ?? 0);
      const exposure = r.impressions ?? r.views ?? r.members_reached;
      return {
        postId: r.post_id, acceptedAt: r.accepted_at, caption: r.caption, angle: r.generator.angle ?? null, templateId: r.generator.templateId ?? null,
        mediaKind: r.media_kind, source: r.source, capturedAt: r.captured_at, impressions: r.impressions, reactions: r.reactions, comments: r.comments,
        reshares: r.reshares, clicks: r.clicks, membersReached: r.members_reached, isMock: r.is_mock,
        engagementRate: exposure && exposure > 0 ? eng / exposure : null,
        provider: r.provider, views: r.views, saves: r.saves, exposure,
        avgViewPct: r.avg_view_pct === null ? null : Number(r.avg_view_pct), avgViewDurationS: r.avg_view_duration_s === null ? null : Number(r.avg_view_duration_s),
      };
    })
    .sort((a, b) => +b.acceptedAt - +a.acceptedAt);
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

type Group = { key: string; posts: number; impressions: number; engagements: number; engagementRate: number | null };

function groupBy(perf: PostPerformance[], keyOf: (p: PostPerformance) => string | null): Group[] {
  const m = new Map<string, Group>();
  for (const p of perf) {
    const k = keyOf(p);
    if (!k || p.exposure === null) continue;
    const g = m.get(k) ?? { key: k, posts: 0, impressions: 0, engagements: 0, engagementRate: null };
    g.posts++;
    g.impressions += p.exposure;
    g.engagements += (p.reactions ?? 0) + (p.comments ?? 0) + (p.reshares ?? 0) + (p.saves ?? 0);
    m.set(k, g);
  }
  return [...m.values()].map((g) => ({ ...g, engagementRate: g.impressions ? g.engagements / g.impressions : null })).sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0));
}

/** Aggregates computed only from stored real metrics. Sample sizes are returned with every group. */
export async function analyticsSummary(workspaceId: string, tz: string, days = 90) {
  const perf = (await postPerformance(workspaceId, days)).filter((p) => !p.isMock);
  const withImp = perf.filter((p) => p.exposure !== null);
  const totals = withImp.reduce((t, p) => ({ impressions: t.impressions + (p.exposure ?? 0), reactions: t.reactions + (p.reactions ?? 0), comments: t.comments + (p.comments ?? 0), reshares: t.reshares + (p.reshares ?? 0) }), { impressions: 0, reactions: 0, comments: 0, reshares: 0 });
  const published = await q1<{ n: number }>(`SELECT count(*)::int n FROM publications WHERE workspace_id=$1 AND NOT is_mock AND accepted_at > now() - make_interval(days => $2)`, [workspaceId, days]);
  return {
    days,
    publishedPosts: published?.n ?? 0,
    postsWithMetrics: withImp.length,
    providerSourced: perf.filter((p) => p.source === "provider_api").length,
    ownerEntered: perf.filter((p) => p.source === "owner_entered").length,
    totals,
    engagementRate: totals.impressions ? (totals.reactions + totals.comments + totals.reshares) / totals.impressions : null,
    medianEngagementRate: median(withImp.map((p) => p.engagementRate).filter((x): x is number => x !== null)),
    byAngle: groupBy(withImp, (p) => p.angle),
    byFormat: groupBy(withImp, (p) => (p.mediaKind ? (p.mediaKind.includes("video") ? "video" : p.mediaKind === "rendered_document" ? "carousel" : "image") : "text")),
    byHour: groupBy(withImp, (p) => DateTime.fromJSDate(p.acceptedAt, { zone: tz }).toFormat("HH':00'")),
    posts: perf,
  };
}

/** Daily: proactive token-expiry warnings (7 days and 1 day), deduplicated per threshold. */
export async function tokenExpiryWarnings(now = new Date()) {
  const rows = await q<{ id: string; workspace_id: string; display_name: string | null; token_expires_at: Date }>(
    `SELECT id, workspace_id, display_name, token_expires_at FROM social_connections
      WHERE status='ACTIVE' AND provider <> 'mock' AND token_expires_at IS NOT NULL AND token_expires_at < $1::timestamptz + interval '7 days'`,
    [now],
  );
  let n = 0;
  for (const r of rows) {
    const days = (r.token_expires_at.getTime() - now.getTime()) / 864e5;
    const threshold = days <= 1 ? "1d" : "7d";
    const res = await q(
      `INSERT INTO notifications(workspace_id, severity, kind, message, entity_type, entity_id, dedupe_key)
       VALUES ($1,$2,'token_expiring',$3,'social_connection',$4,$5) ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`,
      [r.workspace_id, threshold === "1d" ? "danger" : "warning",
        `LinkedIn access for ${r.display_name ?? "a connected account"} expires ${days < 0 ? "now" : `in ${Math.max(0, Math.round(days))} day(s)`}. Reconnect it to keep scheduled posts running.`,
        r.id, `expiry:${r.id}:${threshold}:${r.token_expires_at.toISOString().slice(0, 10)}`],
    );
    n += res.length;
  }
  return n;
}
