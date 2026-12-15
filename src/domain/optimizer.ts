import { q } from "@/lib/db";
import type { Angle } from "@/content/types";
import { median, postPerformance } from "./analytics";

/**
 * Campaign optimization: a Beta-Bernoulli Thompson-sampling bandit over content angles.
 *
 * Reward per post (0..1), from real signals only:
 *  - With real metrics (impressions > 0): engagement rate relative to the workspace median,
 *    r = er / (er + median). Requires >= 3 posts with metrics to define the median.
 *  - Otherwise, owner feedback on generated drafts: approved unedited 0.7, approved after edits 0.5,
 *    rejected (cancelled/missed without approval) 0.15. Auto-approved (policy) posts carry no human
 *    signal and are ignored until they have metrics.
 * Arms with no data keep the uniform Beta(1,1) prior, so new angles still get explored.
 */
export type ArmStats = { angle: string; n: number; reward: number; metricsPosts: number; feedbackPosts: number; mean: number; probBest: number };
export type Rng = () => number;

function gaussian(rng: Rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Marsaglia–Tsang gamma sampler (shape >= 1 here, as Beta parameters start at 1). */
function gamma(shape: number, rng: Rng): number {
  if (shape < 1) return gamma(shape + 1, rng) * Math.pow(rng(), 1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do { x = gaussian(rng); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(a: number, b: number, rng: Rng) {
  const x = gamma(a, rng), y = gamma(b, rng);
  return x / (x + y);
}

export async function armRewards(workspaceId: string, allowed: readonly string[]) {
  const perf = (await postPerformance(workspaceId, 365)).filter((p) => !p.isMock && p.engagementRate !== null);
  const med = perf.length >= 3 ? median(perf.map((p) => p.engagementRate!)) : null;
  const metricReward = new Map<string, number>();
  if (med !== null && med > 0) for (const p of perf) metricReward.set(p.postId, p.engagementRate! / (p.engagementRate! + med));
  const fb = await q<{ id: string; angle: string | null; status: string; approved_by: string | null; revision_no: number; generated: boolean }>(
    `SELECT p.id, r.generator->>'angle' AS angle, p.status, ar.approved_by, r.revision_no,
            (first.source IN ('template','ai')) AS generated
       FROM posts p JOIN post_revisions r ON r.id = p.latest_revision_id
       JOIN post_revisions first ON first.post_id = p.id AND first.revision_no = 1
       LEFT JOIN post_revisions ar ON ar.id = p.approved_revision_id
      WHERE p.workspace_id = $1 AND COALESCE(r.generator->>'angle', first.generator->>'angle') IS NOT NULL`,
    [workspaceId],
  );
  const arms = new Map<string, { n: number; reward: number; metricsPosts: number; feedbackPosts: number }>(allowed.map((a) => [a, { n: 0, reward: 0, metricsPosts: 0, feedbackPosts: 0 }]));
  for (const p of fb) {
    if (!p.angle || !arms.has(p.angle)) continue;
    const arm = arms.get(p.angle)!;
    const m = metricReward.get(p.id);
    if (m !== undefined) {
      arm.n++; arm.reward += m; arm.metricsPosts++;
      continue;
    }
    if (!p.generated) continue;
    let r: number | null = null;
    if (p.approved_by?.startsWith("user:")) r = p.revision_no === 1 ? 0.7 : 0.5;
    else if (!p.approved_by && ["CANCELLED", "MISSED"].includes(p.status)) r = 0.15;
    if (r === null) continue;
    arm.n++; arm.reward += r; arm.feedbackPosts++;
  }
  return { arms, medianEngagementRate: med };
}

export async function optimizerStats(workspaceId: string, allowed: readonly string[], rng: Rng = Math.random, draws = 2000): Promise<{ arms: ArmStats[]; medianEngagementRate: number | null }> {
  const { arms, medianEngagementRate } = await armRewards(workspaceId, allowed);
  const list = [...arms.entries()];
  const wins = new Map<string, number>(list.map(([a]) => [a, 0]));
  for (let i = 0; i < draws; i++) {
    let best = "", bestV = -1;
    for (const [a, s] of list) {
      const v = sampleBeta(1 + s.reward, 1 + s.n - s.reward, rng);
      if (v > bestV) { bestV = v; best = a; }
    }
    wins.set(best, (wins.get(best) ?? 0) + 1);
  }
  return {
    medianEngagementRate,
    arms: list.map(([angle, s]) => ({ angle, ...s, mean: (1 + s.reward) / (2 + s.n), probBest: (wins.get(angle) ?? 0) / draws })).sort((a, b) => b.mean - a.mean),
  };
}

/** One Thompson draw per arm; the highest sample wins. */
export async function chooseAngle(workspaceId: string, allowed: readonly Angle[], rng: Rng = Math.random): Promise<{ angle: Angle; sample: number; n: number }> {
  const { arms } = await armRewards(workspaceId, allowed);
  let best: { angle: Angle; sample: number; n: number } | null = null;
  for (const a of allowed) {
    const s = arms.get(a)!;
    const v = sampleBeta(1 + s.reward, 1 + s.n - s.reward, rng);
    if (!best || v > best.sample) best = { angle: a, sample: v, n: s.n };
  }
  return best!;
}
