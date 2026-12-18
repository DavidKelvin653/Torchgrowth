import { DateTime } from "luxon";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { remember } from "@/agents/memory";
import { median, postPerformance } from "./analytics";

/**
 * Organic growth engine (MVP 4 Phase F).
 * Experiments group real posts into arms and are judged only on stored metrics from the platform API or the owner.
 * Mock publications are never counted. A winner is declared only when a two-proportion z-test says so;
 * metrics without per-impression counts (views, average view %) give a "directional" reading and say so.
 */
export const VARIABLES = ["angle", "caption", "hook", "cta", "thumbnail", "format", "posting_time"] as const;
export const METRICS = ["engagement_rate", "click_rate", "views", "avg_view_pct"] as const;
export const ARMS = ["A", "B", "C", "D"] as const;
export const VARIABLE_LABEL: Record<(typeof VARIABLES)[number], string> = { angle: "Content angle", caption: "Caption", hook: "Opening hook", cta: "Call to action", thumbnail: "Thumbnail / cover", format: "Format", posting_time: "Posting time" };
export const METRIC_LABEL: Record<(typeof METRICS)[number], string> = { engagement_rate: "Engagement rate", click_rate: "Click rate (tracked links)", views: "Views", avg_view_pct: "Average % viewed" };
const PROPORTION = new Set(["engagement_rate", "click_rate"]);
const MAX_WAIT_DAYS = 30;

export const ExperimentInput = z.object({
  name: z.string().trim().min(2).max(120),
  hypothesis: z.string().trim().min(5).max(600),
  variable: z.enum(VARIABLES),
  metric: z.enum(METRICS).default("engagement_rate"),
  minExposure: z.number().int().min(0).max(10_000_000).default(300),
  maturityHours: z.number().int().min(1).max(720).default(72),
  campaignId: z.string().uuid().nullable().default(null),
  posts: z.array(z.object({ postId: z.string().uuid(), arm: z.enum(ARMS), note: z.string().trim().max(200).optional() })).min(2).max(16),
}).strict();
export type ExperimentInputT = z.input<typeof ExperimentInput>;

export type ArmStat = { arm: string; posts: number; published: number; matured: number; exposure: number; successes: number; value: number | null; sources: string[] };
export type ExperimentResult = { arms: ArmStat[]; winner: string | null; confidence: "significant" | "directional" | "insufficient"; pValue: number | null; liftPct: number | null; verdict: string };
export type ExperimentRow = { id: string; name: string; hypothesis: string; variable: (typeof VARIABLES)[number]; metric: (typeof METRICS)[number]; provider: string; campaign_id: string | null;
  min_exposure: number; maturity_hours: number; status: string; result: ExperimentResult | null; evaluated_at: Date | null; concluded_at: Date | null; created_by: string; created_at: Date };

export async function createExperiment(workspaceId: string, actor: string, raw: unknown) {
  const i = ExperimentInput.parse(raw);
  const ids = [...new Set(i.posts.map((p) => p.postId))];
  if (ids.length !== i.posts.length) throw new AppError("DUPLICATE_POST", "A post can be in only one arm", 422);
  if (new Set(i.posts.map((p) => p.arm)).size < 2) throw new AppError("ONE_ARM", "An experiment needs at least two arms (A and B)", 422);
  const rows = await q<{ id: string; provider: string; in_exp: boolean }>(
    `SELECT p.id, c.provider, EXISTS (SELECT 1 FROM growth_experiment_posts g WHERE g.post_id=p.id) in_exp
       FROM posts p JOIN social_connections c ON c.id=p.connection_id WHERE p.workspace_id=$1 AND p.id = ANY($2::uuid[]) AND p.status NOT IN ('REJECTED','CANCELLED')`, [workspaceId, ids]);
  if (rows.length !== ids.length) throw notFound("One or more posts");
  if (rows.some((r) => r.in_exp)) throw new AppError("POST_IN_EXPERIMENT", "A post is already part of another experiment", 409);
  const providers = new Set(rows.map((r) => r.provider));
  if (providers.size !== 1) throw new AppError("MIXED_PLATFORMS", "Compare posts on one platform only; audiences and metrics differ between platforms", 422);
  if (i.metric === "avg_view_pct" && ![...providers].some((p) => p === "youtube" || p === "mock")) throw new AppError("METRIC_UNAVAILABLE", "Average % viewed is only reported for YouTube videos", 422);
  if (i.campaignId && !(await q1(`SELECT 1 FROM campaigns WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.campaignId]))) throw notFound("Campaign");
  return tx(async (c) => {
    const e = await q1<{ id: string }>(
      `INSERT INTO growth_experiments(workspace_id, name, hypothesis, variable, metric, provider, campaign_id, min_exposure, maturity_hours, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [workspaceId, i.name, i.hypothesis, i.variable, i.metric, [...providers][0], i.campaignId, i.minExposure, i.maturityHours, actor], c);
    for (const p of i.posts) await q(`INSERT INTO growth_experiment_posts(experiment_id, workspace_id, arm, post_id, note) VALUES ($1,$2,$3,$4,$5)`, [e!.id, workspaceId, p.arm, p.postId, p.note ?? null], c);
    await audit({ workspaceId, actor, action: "experiment.create", entityType: "growth_experiment", entityId: e!.id, metadata: { variable: i.variable, metric: i.metric, posts: ids.length } }, c);
    return { id: e!.id };
  });
}

export async function listExperiments(workspaceId: string) {
  const ex = await q<ExperimentRow>(`SELECT * FROM growth_experiments WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 100`, [workspaceId]);
  const posts = await q<{ experiment_id: string; arm: string; post_id: string; note: string | null; status: string; caption: string; url: string | null }>(
    `SELECT g.experiment_id, g.arm, g.post_id, g.note, p.status, r.caption, pb.permalink url
       FROM growth_experiment_posts g JOIN posts p ON p.id=g.post_id LEFT JOIN post_revisions r ON r.id=p.latest_revision_id LEFT JOIN publications pb ON pb.post_id=p.id
      WHERE g.workspace_id=$1 ORDER BY g.arm`, [workspaceId]);
  return ex.map((e) => ({ ...e, posts: posts.filter((p) => p.experiment_id === e.id) }));
}

export async function cancelExperiment(workspaceId: string, actor: string, id: string) {
  const r = await q1(`UPDATE growth_experiments SET status='cancelled', concluded_at=now() WHERE workspace_id=$1 AND id=$2 AND status IN ('draft','running') RETURNING id`, [workspaceId, id]);
  if (!r) throw new AppError("NOT_OPEN", "Only draft or running experiments can be cancelled", 409);
  await audit({ workspaceId, actor, action: "experiment.cancel", entityType: "growth_experiment", entityId: id });
}

// ---- statistics ---------------------------------------------------------------------------------
/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf approximation, |error| < 1.5e-7). */
export function normCdf(z: number) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}
/** Two-sided two-proportion z-test. Returns null when either arm has no trials or the pooled rate is 0 or 1. */
export function twoProportionP(s1: number, n1: number, s2: number, n2: number): number | null {
  if (n1 <= 0 || n2 <= 0) return null;
  const p = (s1 + s2) / (n1 + n2);
  if (p <= 0 || p >= 1) return null;
  const z = (s1 / n1 - s2 / n2) / Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return 2 * (1 - normCdf(Math.abs(z)));
}

/** Judges arm statistics. Bonferroni-corrected alpha 0.05 for best-vs-each comparisons. */
export function judge(metric: string, arms: ArmStat[], ready: boolean, enoughExposure: boolean): Omit<ExperimentResult, "arms"> {
  const ranked = arms.filter((a) => a.value !== null).sort((a, b) => b.value! - a.value!);
  if (ranked.length < 2 || !ready) return { winner: null, confidence: "insufficient", pValue: null, liftPct: null, verdict: ready ? "Not enough measured arms yet." : "Waiting for every arm to be published and its metrics to mature." };
  const [best, second] = [ranked[0]!, ranked[1]!];
  const liftPct = second.value! > 0 ? ((best.value! - second.value!) / second.value!) * 100 : null;
  if (!PROPORTION.has(metric)) {
    if (best.value === second.value) return { winner: null, confidence: "directional", pValue: null, liftPct: 0, verdict: "Arms performed the same." };
    return { winner: best.arm, confidence: "directional", pValue: null, liftPct, verdict: `Arm ${best.arm} leads${liftPct !== null ? ` by ${liftPct.toFixed(0)}%` : ""}. Directional only: the platform reports this metric as an aggregate, so no significance test is possible. Repeat before relying on it.` };
  }
  if (!enoughExposure) return { winner: null, confidence: "insufficient", pValue: null, liftPct, verdict: "Some arms have not reached the minimum exposure yet." };
  const alpha = 0.05 / (ranked.length - 1);
  const ps = ranked.slice(1).map((o) => twoProportionP(best.successes, best.exposure, o.successes, o.exposure));
  const worst = ps.some((p) => p === null) ? null : Math.max(...(ps as number[]));
  if (worst !== null && worst < alpha) return { winner: best.arm, confidence: "significant", pValue: worst, liftPct, verdict: `Arm ${best.arm} won${liftPct !== null ? ` (+${liftPct.toFixed(0)}% vs arm ${second.arm})` : ""}, p = ${worst.toPrecision(2)}.` };
  return { winner: null, confidence: "insufficient", pValue: worst, liftPct, verdict: `No significant difference${worst !== null ? ` (p = ${worst.toPrecision(2)})` : ""}. Arm ${best.arm} is ahead but this could be chance.` };
}

/** Recomputes an experiment from stored metrics and advances its status. Never invents numbers. */
export async function evaluateExperiment(workspaceId: string, id: string, now = new Date()) {
  const e = await q1<ExperimentRow>(`SELECT * FROM growth_experiments WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!e) throw notFound("Experiment");
  if (!["draft", "running"].includes(e.status)) return { status: e.status, result: e.result };
  const rows = await q<{ arm: string; post_id: string; accepted_at: Date | null; is_mock: boolean | null; source: string | null; impressions: number | null; views: number | null; members_reached: number | null;
    eng: number | null; metric_clicks: number | null; avg_view_pct: string | null; link_clicks: number }>(
    `SELECT g.arm, g.post_id, pb.accepted_at, pb.is_mock, m.source, m.impressions, m.views, m.members_reached,
            COALESCE(m.reactions,0)+COALESCE(m.comments,0)+COALESCE(m.reshares,0)+COALESCE(m.saves,0) eng, m.clicks metric_clicks, m.avg_view_pct::text,
            (SELECT count(*)::int FROM link_clicks lc JOIN tracked_links l ON l.id=lc.link_id WHERE l.post_id=g.post_id AND lc.device <> 'bot') link_clicks
       FROM growth_experiment_posts g LEFT JOIN publications pb ON pb.post_id=g.post_id
       LEFT JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=g.post_id ORDER BY captured_at DESC LIMIT 1) m ON true
      WHERE g.experiment_id=$1 ORDER BY g.arm`, [id]);
  const matureBefore = now.getTime() - e.maturity_hours * 3600_000;
  const arms = [...new Set(rows.map((r) => r.arm))].map((arm): ArmStat => {
    const list = rows.filter((r) => r.arm === arm);
    const live = list.filter((r) => r.accepted_at && !r.is_mock);
    const counted = live.filter((r) => r.accepted_at!.getTime() <= matureBefore && r.source);
    const exposure = counted.reduce((n, r) => n + (r.impressions ?? r.views ?? r.members_reached ?? 0), 0);
    let successes = 0; let value: number | null;
    if (e.metric === "engagement_rate") { successes = counted.reduce((n, r) => n + (r.eng ?? 0), 0); value = exposure > 0 ? successes / exposure : null; }
    else if (e.metric === "click_rate") { successes = counted.reduce((n, r) => n + Math.max(r.link_clicks, r.metric_clicks ?? 0), 0); value = exposure > 0 ? successes / exposure : null; }
    else if (e.metric === "views") { const v = counted.filter((r) => r.views !== null); value = v.length ? v.reduce((n, r) => n + r.views!, 0) / v.length : null; }
    else { const v = counted.filter((r) => r.avg_view_pct !== null); value = v.length ? median(v.map((r) => Number(r.avg_view_pct))) : null; }
    return { arm, posts: list.length, published: live.length, matured: counted.length, exposure, successes, value, sources: [...new Set(counted.map((r) => r.source!))] };
  });
  const anyPublished = arms.some((a) => a.published > 0);
  const ready = arms.every((a) => a.posts === a.matured);
  const enoughExposure = arms.every((a) => a.exposure >= e.min_exposure);
  const j = judge(e.metric, arms, ready, enoughExposure);
  const result: ExperimentResult = { arms, ...j };
  const firstPublished = rows.filter((r) => r.accepted_at && !r.is_mock).map((r) => r.accepted_at!.getTime()).sort()[0];
  const stale = firstPublished !== undefined && now.getTime() - firstPublished > MAX_WAIT_DAYS * 86400_000;
  let status = anyPublished ? "running" : "draft";
  if (ready && j.confidence !== "insufficient") status = "concluded";
  else if (ready && PROPORTION.has(e.metric) && enoughExposure) status = "inconclusive";
  else if (stale) { status = "inconclusive"; result.verdict = `Stopped after ${MAX_WAIT_DAYS} days without enough data. ${result.verdict}`; }
  await q(`UPDATE growth_experiments SET status=$3, result=$4, evaluated_at=$5::timestamptz, concluded_at=CASE WHEN $3 IN ('concluded','inconclusive') THEN $5::timestamptz ELSE NULL END WHERE workspace_id=$1 AND id=$2`,
    [workspaceId, id, status, JSON.stringify(result), now]);
  if (status === "concluded" || status === "inconclusive") {
    const content = `Experiment "${e.name}" (${VARIABLE_LABEL[e.variable]}, ${METRIC_LABEL[e.metric]}, ${e.provider}): ${result.verdict} Hypothesis: ${e.hypothesis}`;
    await remember(workspaceId, { kind: "result", content, source: "system", sourceId: id, importance: j.confidence === "significant" ? 4 : 2 }).catch(() => undefined);
    await audit({ workspaceId, actor: "system:growth", action: `experiment.${status}`, entityType: "growth_experiment", entityId: id, metadata: { winner: j.winner, confidence: j.confidence, pValue: j.pValue } });
  }
  return { status, result };
}

export async function evaluateOpenExperiments(now = new Date()) {
  const open = await q<{ id: string; workspace_id: string }>(`SELECT id, workspace_id FROM growth_experiments WHERE status IN ('draft','running') ORDER BY evaluated_at NULLS FIRST LIMIT 200`);
  let concluded = 0;
  for (const e of open) {
    const r = await evaluateExperiment(e.workspace_id, e.id, now);
    if (r.status === "concluded" || r.status === "inconclusive") concluded++;
  }
  return { evaluated: open.length, concluded };
}

// ---- descriptive insights (real data, with sample sizes) ------------------------------------------
const MIN_N = 3;
type Bucket = { label: string; n: number; medianEngagementRate: number | null };
const bucketise = <T,>(items: T[], key: (x: T) => string | null, val: (x: T) => number | null, order?: string[]): Bucket[] => {
  const m = new Map<string, number[]>();
  for (const x of items) { const k = key(x); const v = val(x); if (k !== null && v !== null) m.set(k, [...(m.get(k) ?? []), v]); }
  const out = [...m.entries()].map(([label, v]) => ({ label, n: v.length, medianEngagementRate: median(v) }));
  return order ? out.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label)) : out.sort((a, b) => (b.medianEngagementRate ?? 0) - (a.medianEngagementRate ?? 0));
};

const DAYPARTS = ["00–06", "06–09", "09–12", "12–15", "15–18", "18–21", "21–24"];
const daypart = (h: number) => (h < 6 ? DAYPARTS[0] : h < 9 ? DAYPARTS[1] : h < 12 ? DAYPARTS[2] : h < 15 ? DAYPARTS[3] : h < 18 ? DAYPARTS[4] : h < 21 ? DAYPARTS[5] : DAYPARTS[6])!;
const CAPTION_LEN = ["≤80", "81–200", "201–600", ">600"];
const captionLen = (n: number) => (n <= 80 ? CAPTION_LEN[0] : n <= 200 ? CAPTION_LEN[1] : n <= 600 ? CAPTION_LEN[2] : CAPTION_LEN[3])!;

/** Publishing-time, caption and retention patterns from the last 180 days of real (non-mock) posts. */
export async function growthInsights(workspaceId: string, tz: string) {
  const perf = (await postPerformance(workspaceId, 180)).filter((p) => !p.isMock && p.engagementRate !== null);
  const durations = new Map((await q<{ post_id: string; duration_ms: number | null }>(
    `SELECT p.id post_id, a.duration_ms FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN assets a ON a.id=r.media_asset_id WHERE p.workspace_id=$1 AND a.duration_ms IS NOT NULL`, [workspaceId])).map((r) => [r.post_id, r.duration_ms]));
  const platforms = [...new Set(perf.map((p) => p.provider))].map((platform) => {
    const list = perf.filter((p) => p.provider === platform);
    const local = (p: (typeof list)[number]) => DateTime.fromJSDate(p.acceptedAt, { zone: tz });
    const days = bucketise(list, (p) => local(p).toFormat("ccc"), (p) => p.engagementRate, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    const parts = bucketise(list, (p) => daypart(local(p).hour), (p) => p.engagementRate, DAYPARTS);
    const usable = (b: Bucket[]) => b.filter((x) => x.n >= MIN_N).sort((a, c) => (c.medianEngagementRate ?? 0) - (a.medianEngagementRate ?? 0));
    const untested = DAYPARTS.filter((d) => d !== DAYPARTS[0] && !parts.some((p) => p.label === d && p.n >= MIN_N));
    const videos = list.filter((p) => p.avgViewPct !== null);
    const durationBucket = (p: (typeof list)[number]) => { const d = durations.get(p.postId); return d == null ? null : d <= 15000 ? "≤15 s" : d <= 60000 ? "16–60 s" : d <= 180000 ? "1–3 min" : ">3 min"; };
    return {
      platform, posts: list.length,
      timing: { byDay: days, byDaypart: parts, bestDay: usable(days)[0] ?? null, bestDaypart: usable(parts)[0] ?? null, untestedDayparts: untested },
      captions: {
        byLength: bucketise(list, (p) => captionLen(p.caption.length), (p) => p.engagementRate, CAPTION_LEN),
        question: bucketise(list, (p) => (/\?\s*$/m.test(p.caption.split("\n")[0] ?? "") ? "Opens with a question" : "Opens with a statement"), (p) => p.engagementRate),
        angle: bucketise(list, (p) => p.angle, (p) => p.engagementRate),
      },
      retention: videos.length ? {
        videos: videos.length, medianAvgViewPct: median(videos.map((p) => p.avgViewPct!)),
        byDuration: bucketise(videos, durationBucket, (p) => p.avgViewPct, ["≤15 s", "16–60 s", "1–3 min", ">3 min"]).map((b) => ({ label: b.label, n: b.n, medianAvgViewPct: b.medianEngagementRate })),
        lowest: [...videos].sort((a, b) => a.avgViewPct! - b.avgViewPct!).slice(0, 3).map((p) => ({ postId: p.postId, caption: p.caption.slice(0, 80), avgViewPct: p.avgViewPct })),
      } : null,
    };
  });
  return { minSample: MIN_N, platforms, posts: perf.length };
}
