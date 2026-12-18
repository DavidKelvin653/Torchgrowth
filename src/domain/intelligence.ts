import { DateTime } from "luxon";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { ANGLES, type Angle } from "@/content/types";
import { youtubeAnalyticsBase } from "@/providers/oauth";
import { analyticsSummary, postPerformance, median } from "./analytics";
import { optimizerStats } from "./optimizer";
import { generateDraft } from "./content";
import { createPost, transition } from "./posts";
import { readAuth } from "./bots/util";

/** Growth intelligence assembled from stored real data only. */
export async function growthIntelligence(workspaceId: string, tz: string) {
  const s = await analyticsSummary(workspaceId, tz, 90);
  const opt = await optimizerStats(workspaceId, ANGLES, Math.random, 1500);
  const perf = (await postPerformance(workspaceId, 90)).filter((p) => !p.isMock && p.engagementRate !== null);
  const platforms = [...new Set(perf.map((p) => p.provider))].map((platform) => {
    const list = perf.filter((p) => p.provider === platform);
    const hours = new Map<string, number[]>();
    for (const p of list) { const h = DateTime.fromJSDate(p.acceptedAt, { zone: tz }).toFormat("HH':00'"); hours.set(h, [...(hours.get(h) ?? []), p.engagementRate!]); }
    const best = [...hours.entries()].filter(([, v]) => v.length >= 3).map(([h, v]) => ({ hour: h, median: median(v)!, n: v.length })).sort((a, b) => b.median - a.median)[0] ?? null;
    return { platform, posts: list.length, medianEngagementRate: median(list.map((p) => p.engagementRate!)), bestHour: best, avgRetentionPct: list.some((p) => p.avgViewPct !== null) ? median(list.filter((p) => p.avgViewPct !== null).map((p) => p.avgViewPct!)) : null };
  });
  const campaigns = await q<{ id: string; name: string; status: string; posts: number; published: number; clicks: number; conversions: number; revenue: string | null }>(
    `SELECT c.id, c.name, c.status,
       (SELECT count(*)::int FROM posts p WHERE p.campaign_id=c.id) posts,
       (SELECT count(*)::int FROM publications pb JOIN posts p ON p.id=pb.post_id WHERE p.campaign_id=c.id AND NOT pb.is_mock) published,
       (SELECT count(*)::int FROM link_clicks lc JOIN tracked_links l ON l.id=lc.link_id JOIN posts p ON p.id=l.post_id WHERE p.campaign_id=c.id AND lc.device <> 'bot') clicks,
       (SELECT count(*)::int FROM conversions v JOIN tracked_links l ON l.id=v.link_id JOIN posts p ON p.id=l.post_id WHERE p.campaign_id=c.id) conversions,
       (SELECT sum(v.revenue)::text FROM conversions v JOIN tracked_links l ON l.id=v.link_id JOIN posts p ON p.id=l.post_id WHERE p.campaign_id=c.id) revenue
       FROM campaigns c WHERE c.workspace_id=$1 ORDER BY c.created_at DESC`, [workspaceId]);
  const campaignEffect = await Promise.all(campaigns.map(async (c) => {
    const er = await q1<{ m: string | null }>(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY (COALESCE(m.reactions,0)+COALESCE(m.comments,0)+COALESCE(m.reshares,0)+COALESCE(m.saves,0))::numeric / NULLIF(COALESCE(m.impressions, m.views, m.members_reached),0))::text m
         FROM posts p JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true WHERE p.campaign_id=$1`, [c.id]);
    return { ...c, revenue: c.revenue ? Number(c.revenue) : 0, medianEngagementRate: er?.m ? Number(er.m) : null };
  }));
  return { summary: s, optimizer: opt, platforms, campaigns: campaignEffect };
}

/** YouTube audience composition from the Analytics API (no Data API quota). Real data or null. */
export async function youtubeAudience(workspaceId: string) {
  const auth = await readAuth(workspaceId, "youtube");
  if (!auth) return null;
  const end = DateTime.utc().toISODate()!;
  const start = DateTime.utc().minus({ days: 90 }).toISODate()!;
  const get = async (params: Record<string, string>) => {
    const res = await fetch(`${youtubeAnalyticsBase()}/v2/reports?${new URLSearchParams({ ids: "channel==MINE", startDate: start, endDate: end, ...params })}`, { headers: { Authorization: `Bearer ${auth.accessToken}` }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new AppError("YOUTUBE_ANALYTICS_ERROR", `YouTube Analytics request failed (${res.status})`, 502);
    return (await res.json()) as { rows?: (string | number)[][] };
  };
  const demo = await get({ dimensions: "ageGroup,gender", metrics: "viewerPercentage", sort: "-viewerPercentage" });
  const geo = await get({ dimensions: "country", metrics: "views", sort: "-views", maxResults: "10" });
  return {
    period: { start, end },
    demographics: (demo.rows ?? []).map(([age, gender, pct]) => ({ ageGroup: String(age), gender: String(gender), viewerPercentage: Number(pct) })),
    countries: (geo.rows ?? []).map(([country, views]) => ({ country: String(country), views: Number(views) })),
  };
}

/** Prepares A/B content variations (different angles) as drafts awaiting owner approval. Never scheduled. */
export async function prepareVariations(workspaceId: string, userId: string, i: { productId: string; connectionId: string; angles: Angle[] }) {
  const conn = await q1(`SELECT 1 FROM social_connections WHERE workspace_id=$1 AND id=$2 AND provider IN ('linkedin','mock')`, [workspaceId, i.connectionId]);
  if (!conn) throw notFound("Text-capable connected account");
  const experiment = `exp-${DateTime.now().toFormat("yyyyLLdd-HHmm")}`;
  const ids: string[] = [];
  for (const [n, angle] of i.angles.slice(0, 3).entries()) {
    const d = await generateDraft(workspaceId, i.productId, { angle, withGraphic: true, avoidSimilar: true });
    const id = await tx(async (c) => {
      const { post } = await createPost(c, { workspaceId, connectionId: i.connectionId, productId: i.productId, userId, actor: `user:${userId}`,
        revision: { caption: d.caption, hashtags: d.hashtags, mediaAssetId: d.mediaAssetId, destinationUrl: d.destinationUrl, source: d.source, generator: { ...d.generator, experiment, arm: String.fromCharCode(65 + n) } } });
      await transition(c, post.id, "AWAITING_APPROVAL", `user:${userId}`, `Experiment ${experiment} variant ${String.fromCharCode(65 + n)}`);
      return post.id;
    });
    ids.push(id);
  }
  let experimentId: string | null = null;
  if (ids.length >= 2) {
    const { createExperiment } = await import("./growth");
    experimentId = (await createExperiment(workspaceId, `user:${userId}`, { name: `Angle test ${experiment}`, hypothesis: `Which angle (${i.angles.slice(0, 3).join(", ")}) earns the highest engagement rate for this product?`, variable: "angle", metric: "engagement_rate",
      posts: ids.map((postId, n) => ({ postId, arm: (["A", "B", "C"] as const)[n]!, note: i.angles[n] })) })).id;
  }
  return { experiment, postIds: ids, experimentId };
}
