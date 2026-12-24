import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { metricValue, METRICS, type MetricKey } from "./metrics";

/**
 * Proposals: "Ready for your review". Every proposal says what was found, what was prepared, why, expected impact,
 * resources, evidence, risks and what approving does. Approving runs the stored action exactly once.
 * If a metric is attached, its value is stored at approval and measured again later, so claims can be checked.
 */
export const SCORE_KEYS = ["impact", "evidence", "cost", "difficulty", "risk", "speed", "alignment"] as const;
export type Scores = Record<(typeof SCORE_KEYS)[number], number>;
const score = z.number().int().min(1).max(5);
export const ScoresSchema = z.object({ impact: score, evidence: score, cost: score, difficulty: score, risk: score, speed: score, alignment: score });
/** Weighted 0–100. For cost, difficulty and risk, 5 means low/easy/safe, so higher is always better. */
const WEIGHT: Scores = { impact: 25, evidence: 22, alignment: 15, risk: 12, cost: 10, difficulty: 8, speed: 8 };
export const rankOf = (s: Scores) => Math.round(SCORE_KEYS.reduce((n, k) => n + ((s[k] - 1) / 4) * WEIGHT[k], 0));

export const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mission"), objective: z.string().min(10).max(4000), title: z.string().min(1).max(120), successMetrics: z.array(z.string().max(200)).max(6), agents: z.array(z.string()).max(6), maxTokens: z.number().int().min(1000).max(500_000) }),
  z.object({ type: z.literal("publish_page"), pageId: z.string().uuid(), version: z.number().int().min(1) }),
  z.object({ type: z.literal("publish_site"), siteId: z.string().uuid(), fingerprint: z.string().length(64) }),
  z.object({ type: z.literal("open"), href: z.string().regex(/^\/[a-z]/) }),
]);
export type ActionT = z.infer<typeof Action>;

export const ProposalInput = z.object({
  origin: z.enum(["radar", "doctor", "agent", "simulator"]), agent: z.string().min(1).max(61), kind: z.string().min(1).max(40), title: z.string().trim().min(3).max(160),
  discovered: z.string().min(3).max(1500), prepared: z.string().min(3).max(1500), why: z.string().min(3).max(1000), impact: z.string().min(3).max(600), resources: z.string().min(2).max(400), risks: z.string().min(2).max(600),
  evidence: z.array(z.object({ label: z.string().max(200), value: z.string().max(300), source: z.string().max(120) })).max(8), riskClass: z.enum(["low", "medium", "high"]),
  scores: ScoresSchema, action: Action, dedupeKey: z.string().min(3).max(160), metric: z.enum(METRICS).nullable().default(null),
});
export type ProposalRow = { id: string; origin: string; agent: string; kind: string; title: string; discovered: string; prepared: string; why: string; impact: string; resources: string; evidence: { label: string; value: string; source: string }[]; risks: string; risk_class: "low" | "medium" | "high"; scores: Scores; rank: string; action: ActionT; status: string; owner_note: string | null; metric: MetricKey | null; baseline: string | null; baseline_at: Date | null; measured: string | null; measured_at: Date | null; result: Record<string, unknown> | null; decided_by: string | null; decided_at: Date | null; expires_at: Date; created_at: Date };

/** Creates or refreshes an open proposal. One the owner rejected in the last 60 days is not raised again. */
export async function propose(workspaceId: string, raw: z.input<typeof ProposalInput>) {
  const b = ProposalInput.parse(raw);
  if (await q1(`SELECT 1 FROM proposals WHERE workspace_id=$1 AND dedupe_key=$2 AND ((status='rejected' AND decided_at > now() - interval '60 days') OR (status='executed' AND decided_at > now() - interval '30 days'))`, [workspaceId, b.dedupeKey])) return { id: null, created: false };
  const r = await q1<{ id: string; created: boolean }>(
    `INSERT INTO proposals(workspace_id, origin, agent, kind, title, discovered, prepared, why, impact, resources, evidence, risks, risk_class, scores, rank, action, dedupe_key, metric)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (workspace_id, dedupe_key) WHERE status IN ('pending','revision','approved') DO UPDATE SET discovered=EXCLUDED.discovered, evidence=EXCLUDED.evidence, scores=EXCLUDED.scores, rank=EXCLUDED.rank, expires_at=now() + interval '30 days'
     RETURNING id, (xmax = 0) created`,
    [workspaceId, b.origin, b.agent, b.kind, b.title, b.discovered, b.prepared, b.why, b.impact, b.resources, JSON.stringify(b.evidence), b.risks, b.riskClass, JSON.stringify(b.scores), rankOf(b.scores), JSON.stringify(b.action), b.dedupeKey, b.metric]);
  return { id: r!.id, created: r!.created };
}

export async function listProposals(workspaceId: string, which: "open" | "all" = "open", limit = 60) {
  await q(`UPDATE proposals SET status='expired' WHERE workspace_id=$1 AND status IN ('pending','revision') AND expires_at <= now()`, [workspaceId]);
  return q<ProposalRow>(`SELECT * FROM proposals WHERE workspace_id=$1 AND ($2='all' OR status IN ('pending','revision')) ORDER BY (status IN ('pending','revision')) DESC, CASE WHEN status IN ('pending','revision') THEN rank END DESC NULLS LAST, decided_at DESC NULLS LAST LIMIT $3`, [workspaceId, which, limit]);
}

export const Decision = z.object({ id: z.string().uuid(), decision: z.enum(["approve", "reject", "revise"]), note: z.string().trim().max(1000).optional(), maxTokens: z.number().int().min(1000).max(500_000).optional() }).strict();

export async function decideProposal(workspaceId: string, userId: string, raw: unknown) {
  const b = Decision.parse(raw);
  if (b.decision === "revise" && !b.note) throw new AppError("NOTE_REQUIRED", "Say what should change", 422);
  if (b.decision !== "approve") {
    const to = b.decision === "reject" ? "rejected" : "revision";
    const r = await q1(`UPDATE proposals SET status=$3, owner_note=$4, decided_by=$5, decided_at=now() WHERE workspace_id=$1 AND id=$2 AND status IN ('pending','revision') RETURNING id`, [workspaceId, b.id, to, b.note ?? null, `user:${userId}`]);
    if (!r) throw new AppError("NOT_PENDING", "This proposal was already decided or has expired", 409);
    await audit({ workspaceId, actor: `user:${userId}`, action: `proposal.${to}`, entityType: "proposal", entityId: b.id });
    return { status: to };
  }
  return execute(workspaceId, userId, `user:${userId}`, b.id, b.note, b.maxTokens);
}

/** Claims the proposal atomically, stores the metric baseline, runs the action once and records the verified result. */
async function execute(workspaceId: string, userId: string, by: string, id: string, note?: string, maxTokens?: number) {
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  if (stop?.value.stopped) throw new AppError("EMERGENCY_STOP", "Emergency stop is active. Resume in Settings before approving actions.", 409);
  const p = await q1<ProposalRow>(`UPDATE proposals SET status='approved', owner_note=COALESCE($4, owner_note), decided_by=$3, decided_at=now() WHERE workspace_id=$1 AND id=$2 AND status IN ('pending','revision') AND expires_at > now() RETURNING *`, [workspaceId, id, by, note ?? null]);
  if (!p) throw new AppError("NOT_PENDING", "This proposal was already decided or has expired", 409);
  await audit({ workspaceId, actor: by, action: "proposal.approved", entityType: "proposal", entityId: id, metadata: { action: p.action.type } });
  try {
    if (p.metric) await q(`UPDATE proposals SET baseline=$2, baseline_at=now() WHERE id=$1`, [id, await metricValue(workspaceId, p.metric)]);
    const result = await run(workspaceId, userId, p, maxTokens);
    await q(`UPDATE proposals SET status='executed', result=$2 WHERE id=$1`, [id, JSON.stringify(result)]);
    return { status: "executed", ...result };
  } catch (e) {
    const message = e instanceof AppError || e instanceof z.ZodError ? (e instanceof AppError ? e.message : "The prepared action is no longer valid") : "The action failed";
    await q(`UPDATE proposals SET status='failed', result=$2 WHERE id=$1`, [id, JSON.stringify({ error: message })]);
    throw e;
  }
}

async function run(workspaceId: string, userId: string, p: ProposalRow, maxTokens?: number): Promise<{ summary: string; href: string }> {
  const a = Action.parse(p.action);
  if (a.type === "mission") {
    const { createMission } = await import("@/agents/missions");
    const missionId = await createMission(workspaceId, userId, { objective: `${a.objective}${p.owner_note ? `\n\nOwner's note: ${p.owner_note}` : ""}`.slice(0, 4000), title: a.title, successMetrics: a.successMetrics, agents: a.agents, maxTokensPerRun: maxTokens ?? a.maxTokens });
    return { summary: "Mission started. Drafts and sensitive steps still come back to you.", href: `/missions?m=${missionId}` };
  }
  if (a.type === "publish_page") {
    const { publishPage } = await import("./pages");
    const page = await publishPage(workspaceId, userId, a.pageId, a.version);
    return { summary: `Page is live at /p/${page.slug}`, href: `/p/${page.slug}` };
  }
  if (a.type === "publish_site") {
    const { publishSite } = await import("./sites");
    const r = await publishSite(workspaceId, userId, a.siteId, { fingerprint: a.fingerprint, note: p.title });
    return { summary: `Website is live at /s/${r.slug}`, href: `/s/${r.slug}` };
  }
  return { summary: "Accepted. Open it to finish the work.", href: a.href };
}

/** Executive level only: starts the best low-risk mission proposal without asking, one unattended mission at a time. */
export async function autoStart(workspaceId: string, tz: string, now = new Date()) {
  const { getPolicy, autoBlocked } = await import("@/agents/autonomy");
  const policy = await getPolicy(workspaceId);
  if (policy.level !== "executive" || (await autoBlocked(workspaceId, tz, policy, now))) return null;
  if (await q1(`SELECT 1 FROM proposals p JOIN missions m ON p.result->>'href' = '/missions?m=' || m.id WHERE p.workspace_id=$1 AND p.decided_by='autonomy:executive' AND m.status IN ('planning','active','running','awaiting_approval')`, [workspaceId])) return null;
  const p = await q1<{ id: string }>(`SELECT id FROM proposals WHERE workspace_id=$1 AND status='pending' AND expires_at > now() AND risk_class='low' AND action->>'type'='mission' AND (scores->>'evidence')::int >= 3 ORDER BY rank DESC LIMIT 1`, [workspaceId]);
  const owner = await q1<{ owner_id: string }>(`SELECT owner_id FROM workspaces WHERE id=$1 AND status='ACTIVE'`, [workspaceId]);
  if (!p || !owner) return null;
  const r = await execute(workspaceId, owner.owner_id, "autonomy:executive", p.id, undefined, policy.mission_token_cap);
  await audit({ workspaceId, actor: "autonomy:executive", action: "autonomy.auto_executed", entityType: "proposal", entityId: p.id });
  await notify({ workspaceId, severity: "info", kind: "auto_mission", message: "Your agents started a low-risk mission under Executive autonomy. Review or stop it in Missions.", entityType: "proposal", entityId: p.id });
  return r;
}

/** 14 days after approval, re-reads the attached metric. A change is reported as "after", never as "because of". */
export async function measureImpact(now = new Date()) {
  const rows = await q<{ id: string; workspace_id: string; metric: MetricKey }>(`SELECT id, workspace_id, metric FROM proposals WHERE status='executed' AND metric IS NOT NULL AND baseline IS NOT NULL AND measured_at IS NULL AND baseline_at < $1::timestamptz - interval '14 days' LIMIT 200`, [now]);
  for (const r of rows) await q(`UPDATE proposals SET measured=$2, measured_at=now() WHERE id=$1`, [r.id, await metricValue(r.workspace_id, r.metric)]);
  return rows.length;
}
