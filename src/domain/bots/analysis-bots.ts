import { DateTime } from "luxon";
import { q, q1, tx } from "@/lib/db";
import { ANGLES, type Angle } from "@/content/types";
import { analyticsSummary, collectMetrics, median, postPerformance } from "../analytics";
import { optimizerStats } from "../optimizer";
import { generateDraft } from "../content";
import { createPost, transition } from "../posts";
import { conversionStats } from "../conversions";
import { ready } from "./util";
import type { BotDefinition, Finding } from "./types";

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

/** Torch Performance: collects real metrics, finds top performers, declines and weak retention. */
export const performanceBot: BotDefinition = {
  key: "performance", name: "Torch Performance", purpose: "Collects real post metrics, spots high performers, declining engagement and weak video retention.",
  defaultIntervalMinutes: 60, defaultDailyRunLimit: 30,
  availability: async () => ready(),
  async run(ctx) {
    const collected = await collectMetrics({ workspaceId: ctx.workspaceId });
    const perf = (await postPerformance(ctx.workspaceId, 120)).filter((p) => !p.isMock && p.engagementRate !== null);
    const findings: Finding[] = [];
    const byPlatform = new Map<string, typeof perf>();
    for (const p of perf) byPlatform.set(p.provider, [...(byPlatform.get(p.provider) ?? []), p]);
    for (const [platform, list] of byPlatform) {
      const sorted = [...list].sort((a, b) => +b.acceptedAt - +a.acceptedAt);
      if (sorted.length >= 10) {
        const recent = median(sorted.slice(0, 5).map((p) => p.engagementRate!))!;
        const prior = median(sorted.slice(5, 10).map((p) => p.engagementRate!))!;
        if (prior > 0 && recent < prior * 0.75)
          findings.push({ kind: "decline", severity: "warning", title: `${platform}: engagement down ${Math.round((1 - recent / prior) * 100)}% on the last 5 posts`, detail: `Median engagement ${pct(recent)} vs ${pct(prior)} on the 5 posts before. Review which angles and formats changed.`, data: { platform, recent, prior }, dedupeKey: `decline:${platform}:${sorted[0]!.postId}` });
      }
      const med = list.length >= 5 ? median(list.map((p) => p.engagementRate!)) : null;
      if (med) for (const p of list) if (p.engagementRate! >= med * 1.5)
        findings.push({ kind: "top_post", severity: "opportunity", title: `High performer on ${platform}: ${p.caption.slice(0, 70)}`, detail: `Engagement ${pct(p.engagementRate!)} vs median ${pct(med)}. Consider repeating its angle${p.angle ? ` (${p.angle})` : ""} and format.`, data: { postId: p.postId, platform, angle: p.angle }, dedupeKey: `top:${p.postId}` });
      for (const p of list) if (p.provider === "youtube" && p.avgViewPct !== null && p.avgViewPct < 30)
        findings.push({ kind: "retention", severity: "warning", title: `Low retention: viewers watch ${Math.round(p.avgViewPct)}% of "${p.caption.slice(0, 50)}"`, detail: "Hook viewers in the first seconds and shorten the video.", data: { postId: p.postId }, dedupeKey: `retention:${p.postId}` });
    }
    return { summary: `Collected ${collected.collected} metric snapshot(s); analysed ${perf.length} posts with real metrics; ${findings.length} finding(s).`, findings };
  },
};

/** Torch Opportunity: best posting hours, winning angles, trend matches, calendar gaps, converting links. */
export const opportunityBot: BotDefinition = {
  key: "opportunity", name: "Torch Opportunity", purpose: "Turns real performance, trends and calendar gaps into concrete opportunities.",
  defaultIntervalMinutes: 360, defaultDailyRunLimit: 8,
  availability: async () => ready(),
  async run(ctx) {
    const findings: Finding[] = [];
    const s = await analyticsSummary(ctx.workspaceId, ctx.tz, 90);
    const hours = s.byHour.filter((h) => h.posts >= 3 && h.engagementRate !== null);
    if (hours.length >= 2 && s.medianEngagementRate) {
      const best = hours[0]!;
      if (best.engagementRate! >= s.medianEngagementRate * 1.2)
        findings.push({ kind: "best_time", severity: "opportunity", title: `Posts around ${best.key} (${ctx.tz}) perform best`, detail: `${pct(best.engagementRate!)} engagement across ${best.posts} posts vs ${pct(s.medianEngagementRate)} median. Changing a campaign's time requires your re-authorization.`, data: { hour: best.key, n: best.posts }, dedupeKey: `best_time:${best.key}` });
    }
    const opt = await optimizerStats(ctx.workspaceId, ANGLES, Math.random, 1000);
    const top = opt.arms[0];
    if (top && top.n >= 5 && top.probBest >= 0.6)
      findings.push({ kind: "best_angle", severity: "opportunity", title: `"${top.angle}" is your strongest content angle`, detail: `${Math.round(top.probBest * 100)}% chance it is the best of your angles (based on ${top.n} real signals).`, data: { angle: top.angle }, dedupeKey: `best_angle:${top.angle}` });
    const trends = await q<{ topic: string; score: string }>(`SELECT DISTINCT ON (topic) topic, score FROM trend_topics WHERE workspace_id=$1 AND captured_at > now() - interval '3 days' ORDER BY topic, captured_at DESC`, [ctx.workspaceId]);
    const products = await q<{ id: string; name: string; text: string }>(`SELECT id, name, lower(name || ' ' || approved_description || ' ' || array_to_string(approved_facts, ' ')) AS text FROM products WHERE workspace_id=$1 AND status='ACTIVE'`, [ctx.workspaceId]);
    for (const t of trends) for (const p of products) if (p.text.includes(t.topic.toLowerCase()))
      findings.push({ kind: "trend_match", severity: "opportunity", title: `Trending topic "${t.topic}" matches ${p.name}`, detail: "Create a post connecting this topic to your approved facts while it is trending.", data: { topic: t.topic, productId: p.id }, dedupeKey: `trend_match:${t.topic}:${p.id}:${DateTime.fromJSDate(ctx.now).toISOWeekDate()?.slice(0, 8)}` });
    const planned = await q<{ day: string }>(
      `SELECT DISTINCT to_char(x.at AT TIME ZONE $2, 'YYYY-MM-DD') AS day FROM (
         SELECT scheduled_at AS at FROM posts WHERE workspace_id=$1 AND status IN ('SCHEDULED','AWAITING_APPROVAL','APPROVED','QUEUED','RETRY_WAIT') AND scheduled_at IS NOT NULL
         UNION ALL SELECT scheduled_at FROM occurrences WHERE workspace_id=$1 AND state IN ('PLANNED','PREPARING','AWAITING_APPROVAL','SCHEDULED')) x
        WHERE x.at BETWEEN now() AND now() + interval '7 days'`, [ctx.workspaceId, ctx.tz]);
    const plannedDays = new Set(planned.map((p) => p.day));
    const gaps: string[] = [];
    for (let i = 1; i <= 7; i++) { const d = DateTime.fromJSDate(ctx.now, { zone: ctx.tz }).plus({ days: i }).toISODate()!; if (!plannedDays.has(d)) gaps.push(d); }
    if (gaps.length) findings.push({ kind: "calendar_gap", severity: "info", title: `${gaps.length} day(s) in the next week have nothing planned`, detail: gaps.map((d) => DateTime.fromISO(d).toFormat("ccc d LLL")).join(", "), data: { days: gaps }, dedupeKey: `gap:${gaps[0]}:${gaps.length}` });
    const conv = await conversionStats(ctx.workspaceId, 30);
    const best = conv.links.filter((l) => l.human_clicks >= 20 && l.conversionRate !== null).sort((a, b) => b.conversionRate! - a.conversionRate!)[0];
    if (best && best.conversionRate! > 0) findings.push({ kind: "converting_link", severity: "opportunity", title: `Best converting link: ${best.label || best.code} (${pct(best.conversionRate!)})`, detail: `${best.conversions} sales from ${best.human_clicks} clicks in 30 days. Feature this offer more often.`, data: { linkId: best.id }, dedupeKey: `conv_link:${best.id}` });
    return { summary: `${findings.length} opportunity finding(s) from ${s.postsWithMetrics} posts with metrics, ${trends.length} trend topics and the next 7 days' calendar.`, findings };
  },
};

/**
 * Torch Strategy: weekly. Summarises what works and prepares experiment drafts (two angle variants)
 * that wait for owner approval. It never schedules, publishes or changes campaign authorizations.
 */
export const strategyBot: BotDefinition = {
  key: "strategy", name: "Torch Strategy", purpose: "Weekly strategy summary and A/B experiment drafts prepared for your approval (never published automatically).",
  defaultIntervalMinutes: 10080, defaultDailyRunLimit: 2,
  async availability(workspaceId) {
    const c = await q1(`SELECT 1 FROM social_connections WHERE workspace_id=$1 AND status='ACTIVE' AND confirmed_at IS NOT NULL`, [workspaceId]);
    const p = await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND (cardinality(approved_facts) > 0 OR approved_description <> '')`, [workspaceId]);
    if (!c) return { status: "needs_connection", detail: "Needs a connected, confirmed account to prepare drafts for" };
    if (!p) return { status: "unavailable", detail: "Add a product with approved facts first" };
    return ready();
  },
  async run(ctx) {
    const maxPending = Number(ctx.config.maxPendingDrafts ?? 3);
    const pending = await q1<{ n: number }>(`SELECT count(*)::int n FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND p.status='AWAITING_APPROVAL' AND r.generator->>'experiment' IS NOT NULL`, [ctx.workspaceId]);
    const opt = await optimizerStats(ctx.workspaceId, ANGLES, Math.random, 1000);
    const s = await analyticsSummary(ctx.workspaceId, ctx.tz, 30);
    const findings: Finding[] = [];
    const lines = [
      `Last 30 days: ${s.publishedPosts} real posts, ${s.postsWithMetrics} with metrics, engagement ${s.engagementRate === null ? "n/a" : pct(s.engagementRate)}.`,
      opt.arms[0] && opt.arms[0].n > 0 ? `Strongest angle so far: ${opt.arms[0].angle} (${opt.arms[0].n} signals).` : "Not enough signals yet to rank angles; keep experimenting.",
      s.byFormat[0] ? `Best format: ${s.byFormat[0].key} (${s.byFormat[0].engagementRate === null ? "n/a" : pct(s.byFormat[0].engagementRate)}, n=${s.byFormat[0].posts}).` : "",
    ].filter(Boolean);
    let created = 0;
    if ((pending?.n ?? 0) < maxPending) {
      const conn = await q1<{ id: string }>(`SELECT id FROM social_connections WHERE workspace_id=$1 AND status='ACTIVE' AND confirmed_at IS NOT NULL AND provider IN ('linkedin','mock') ORDER BY provider='mock', confirmed_at LIMIT 1`, [ctx.workspaceId]);
      const product = await q1<{ id: string }>(
        `SELECT p.id FROM products p LEFT JOIN tracked_links l ON l.product_id=p.id LEFT JOIN conversions v ON v.link_id=l.id
          WHERE p.workspace_id=$1 AND p.status='ACTIVE' AND (cardinality(p.approved_facts) > 0 OR p.approved_description <> '') GROUP BY p.id ORDER BY count(v.id) DESC, p.created_at LIMIT 1`, [ctx.workspaceId]);
      if (conn && product) {
        const best = (opt.arms[0]?.angle ?? "product-benefit") as Angle;
        const explore = (opt.arms.filter((a) => a.angle !== best).sort((a, b) => a.n - b.n)[0]?.angle ?? "practical-tip") as Angle;
        const experiment = `exp-${DateTime.fromJSDate(ctx.now).toFormat("kkkk-'W'WW")}`;
        const armPosts: { postId: string; arm: "A" | "B"; note: string }[] = [];
        for (const [angle, arm] of [[best, "A: strongest angle"], [explore, "B: least-tested angle"]] as const) {
          if ((pending?.n ?? 0) + created >= maxPending) break;
          try {
            const d = await generateDraft(ctx.workspaceId, product.id, { angle, withGraphic: true, avoidSimilar: true });
            const postId = await tx(async (c) => {
              const { post } = await createPost(c, { workspaceId: ctx.workspaceId, connectionId: conn.id, productId: product.id, userId: null, actor: "bot:strategy",
                revision: { caption: d.caption, hashtags: d.hashtags, mediaAssetId: d.mediaAssetId, destinationUrl: d.destinationUrl, source: d.source, generator: { ...d.generator, experiment, arm } } });
              await transition(c, post.id, "AWAITING_APPROVAL", "bot:strategy", `Experiment ${experiment} ${arm}`);
              return post.id;
            });
            armPosts.push({ postId, arm: arm[0] as "A" | "B", note: `${angle}` });
            created++;
          } catch (e) {
            lines.push(`Could not prepare variant ${arm}: ${(e as Error).message}`);
          }
        }
        if (armPosts.length === 2) {
          const { createExperiment } = await import("../growth");
          await createExperiment(ctx.workspaceId, "bot:strategy", { name: `Angle test ${experiment}`, hypothesis: `The "${armPosts[1]!.note}" angle can match or beat "${armPosts[0]!.note}" on engagement rate.`, variable: "angle", metric: "engagement_rate", posts: armPosts })
            .catch((e: Error) => lines.push(`Experiment not registered: ${e.message}`));
        }
        if (created) findings.push({ kind: "experiment_ready", severity: "opportunity", title: `${created} experiment draft(s) ready for your approval`, detail: "Approve, edit or reject them in Publication History → Drafts. Nothing is scheduled until you approve.", data: { experiment }, dedupeKey: `experiment:${experiment}` });
      }
    }
    findings.push({ kind: "strategy_summary", severity: "info", title: `Weekly strategy: ${DateTime.fromJSDate(ctx.now, { zone: ctx.tz }).toFormat("d LLL yyyy")}`, detail: lines.join(" "), dedupeKey: `summary:${DateTime.fromJSDate(ctx.now).toFormat("kkkk-WW")}` });
    return { summary: `${lines[0]} Prepared ${created} experiment draft(s).`, findings };
  },
};
