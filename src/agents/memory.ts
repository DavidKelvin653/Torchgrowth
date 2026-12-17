import { createHash } from "node:crypto";
import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { growthIntelligence } from "@/domain/intelligence";

/**
 * Shared business memory (PostgreSQL full-text search; no vector extension required). Agents receive only
 * the few memories relevant to the current task. Identical facts are stored once (normalised hash).
 */
export const MEMORY_KINDS = ["preference", "business", "product", "campaign", "finding", "strategy", "result", "summary"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type Memory = { id: string; kind: MemoryKind; content: string; source: string; importance: number; pinned: boolean; created_at: Date; use_count: number };

const normalise = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const memoryHash = (s: string) => createHash("sha256").update(normalise(s)).digest("hex");

export const MemoryInput = z.object({
  kind: z.enum(MEMORY_KINDS),
  content: z.string().trim().min(3).max(1200),
  importance: z.number().int().min(1).max(5).default(3),
  pinned: z.boolean().default(false),
}).strict();

export async function remember(workspaceId: string, i: { kind: MemoryKind; content: string; source: "owner" | "conversation" | "mission" | "bot" | "system" | "agent"; sourceId?: string | null; importance?: number; pinned?: boolean; expiresAt?: Date | null }) {
  const content = i.content.trim().slice(0, 1200);
  if (content.length < 3) throw new AppError("MEMORY_EMPTY", "Nothing to remember", 422);
  const r = await q1<{ id: string; inserted: boolean }>(
    `INSERT INTO agent_memories(workspace_id, kind, content, source, source_id, importance, pinned, content_hash, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (workspace_id, content_hash) DO UPDATE SET importance=GREATEST(agent_memories.importance, EXCLUDED.importance), pinned=agent_memories.pinned OR EXCLUDED.pinned, updated_at=now()
     RETURNING id, (xmax = 0) inserted`,
    [workspaceId, i.kind, content, i.source, i.sourceId ?? null, i.importance ?? 3, i.pinned ?? false, memoryHash(content), i.expiresAt ?? null]);
  return { id: r!.id, duplicate: !r!.inserted };
}

/** Terms for an OR full-text query (stop words are removed by Postgres). */
function orQuery(text: string) {
  const words = [...new Set(normalise(text).split(" ").filter((w) => w.length > 2))].slice(0, 24);
  return words.length ? words.map((w) => `${w}:*`).join(" | ") : null;
}

/**
 * Selective retrieval: pinned memories, then the best full-text matches weighted by importance and recency.
 * Returns at most `limit` items and records their use.
 */
export async function recallMemory(workspaceId: string, query: string, limit = 6): Promise<Memory[]> {
  const tsq = orQuery(query);
  const rows = await q<Memory>(
    `SELECT id, kind, content, source, importance, pinned, created_at, use_count FROM agent_memories
      WHERE workspace_id=$1 AND (expires_at IS NULL OR expires_at > now())
        AND (pinned OR ($2::text IS NOT NULL AND tsv @@ to_tsquery('english', $2)))
      ORDER BY pinned DESC,
        (CASE WHEN $2::text IS NULL THEN 0 ELSE ts_rank(tsv, to_tsquery('english', $2)) END) * (0.6 + importance * 0.2)
          * (1.0 / (1 + extract(epoch FROM now() - updated_at) / 2592000)) DESC
      LIMIT $3`, [workspaceId, tsq, limit]);
  if (rows.length) await q(`UPDATE agent_memories SET use_count=use_count+1, last_used_at=now() WHERE id = ANY($1)`, [rows.map((r) => r.id)]);
  return rows;
}

export async function listMemories(workspaceId: string, kind?: string) {
  return q<Memory & { source_id: string | null; last_used_at: Date | null }>(`SELECT id, kind, content, source, source_id, importance, pinned, created_at, use_count, last_used_at FROM agent_memories
     WHERE workspace_id=$1 AND ($2::text IS NULL OR kind=$2) AND (expires_at IS NULL OR expires_at > now()) ORDER BY pinned DESC, importance DESC, updated_at DESC LIMIT 300`, [workspaceId, kind ?? null]);
}

export async function updateMemory(workspaceId: string, id: string, patch: { pinned?: boolean; importance?: number }) {
  const r = await q1(`UPDATE agent_memories SET pinned=COALESCE($3,pinned), importance=COALESCE($4,importance), updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id, patch.pinned ?? null, patch.importance ?? null]);
  if (!r) throw notFound("Memory");
}

export async function forgetMemory(workspaceId: string, id: string) {
  const r = await q1(`DELETE FROM agent_memories WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]);
  if (!r) throw notFound("Memory");
}

export async function rememberMissionOutcome(m: { id: string; workspace_id: string; title: string; run_no: number }, outcome: string) {
  const first = outcome.split("\n\nTasks:")[0]!.replace(/\s+/g, " ").trim().slice(0, 900);
  await remember(m.workspace_id, { kind: "result", content: `Mission "${m.title}" run ${m.run_no}: ${first}`, source: "mission", sourceId: m.id, importance: 3 });
}

/**
 * Campaign learning without AI: turns measured performance (growth intelligence) into short factual memories,
 * e.g. which platform/format/angle performs best. Runs daily; duplicates are ignored by the hash.
 */
export async function learnFromPerformance(workspaceId: string, tz: string) {
  const g = await growthIntelligence(workspaceId, tz);
  const learned: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const save = async (text: string) => {
    await remember(workspaceId, { kind: "campaign", content: text, source: "system", importance: 4, expiresAt: new Date(Date.now() + 45 * 86400_000) });
    learned.push(text);
  };
  const measured = g.platforms.filter((p) => p.posts >= 3 && p.medianEngagementRate !== null);
  if (measured.length >= 2) {
    const best = [...measured].sort((a, b) => b.medianEngagementRate! - a.medianEngagementRate!)[0]!;
    await save(`Measured (90 days to ${today}): ${best.platform} has the highest median engagement rate, ${(best.medianEngagementRate! * 100).toFixed(1)}% over ${best.posts} posts.`);
  }
  for (const p of g.platforms) {
    if (p.bestHour) await save(`Measured (90 days to ${today}): on ${p.platform}, posts published around ${p.bestHour.hour} (${tz}) performed best (median ${(p.bestHour.median * 100).toFixed(1)}% engagement, ${p.bestHour.n} posts).`);
  }
  return learned;
}
