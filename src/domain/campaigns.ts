import { DateTime, IANAZone } from "luxon";
import type { PoolClient } from "pg";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { audit, notify } from "@/lib/audit";
import { sha256Hex } from "@/lib/crypto";
import { log } from "@/lib/log";
import { ANGLES, type Angle } from "@/content/types";
import { generateDraft } from "./content";
import { chooseAngle } from "./optimizer";
import { approvePost, createPost, schedulePost, transition } from "./posts";
import { enqueue } from "./queue";

export type CampaignRow = {
  id: string;
  workspace_id: string;
  connection_id: string;
  name: string;
  goal: string;
  product_ids: string[];
  weekdays: number[];
  local_time: string;
  timezone: string;
  starts_on: string;
  ends_on: string | null;
  approval_mode: "MANUAL" | "AUTO";
  auto_requires_authorization: boolean;
  content_types: string[];
  angle_rotation: string[];
  optimization_mode: "learn" | "rotate";
  rotation_index: number;
  max_daily_posts: number;
  status: "DRAFT" | "ACTIVE" | "PAUSED" | "STOPPED" | "NEEDS_REAUTHORIZATION";
  policy_version: number;
  authorized_policy_version: number | null;
  authorized_at: Date | null;
  created_at: Date;
};

export const HORIZON_DAYS = 7;
export const PREPARE_AHEAD_HOURS = 36;

/**
 * Occurrence instants for a campaign in [from, to). Computed in the campaign's IANA timezone.
 * DST: a nonexistent local time (spring-forward gap) is shifted forward by Luxon to the first valid
 * instant; an ambiguous local time (fall-back overlap) resolves to the earlier offset. One slot per
 * local date either way, so a DST change can never create a double post.
 */
export function computeOccurrences(c: Pick<CampaignRow, "weekdays" | "local_time" | "timezone" | "starts_on" | "ends_on">, from: Date, to: Date) {
  if (!IANAZone.isValidZone(c.timezone)) throw new AppError("BAD_TIMEZONE", `Unknown timezone ${c.timezone}`, 422);
  const [hh, mm] = c.local_time.split(":").map(Number) as [number, number];
  const out: { localDate: string; slot: string; at: Date }[] = [];
  let day = DateTime.fromJSDate(from, { zone: c.timezone }).startOf("day");
  const start = DateTime.fromISO(c.starts_on, { zone: c.timezone }).startOf("day");
  if (day < start) day = start;
  const end = c.ends_on ? DateTime.fromISO(c.ends_on, { zone: c.timezone }).endOf("day") : null;
  for (let i = 0; i < 400; i++, day = day.plus({ days: 1 })) {
    if (end && day > end) break;
    const at = day.set({ hour: hh, minute: mm, second: 0, millisecond: 0 });
    if (at.toJSDate() >= to) break;
    if (!c.weekdays.includes(day.weekday)) continue;
    if (at.toJSDate() < from) continue;
    out.push({ localDate: day.toISODate()!, slot: c.local_time, at: at.toJSDate() });
  }
  return out;
}

export async function policyFingerprint(c: PoolClient, camp: CampaignRow) {
  const prods = await q<{ id: string; purchase_url: string | null; facts_version: number }>(
    `SELECT id, purchase_url, facts_version FROM products WHERE workspace_id=$1 AND id = ANY($2::uuid[]) ORDER BY id`,
    [camp.workspace_id, camp.product_ids],
    c,
  );
  return sha256Hex(JSON.stringify([camp.connection_id, prods, camp.weekdays, camp.local_time, camp.timezone, camp.starts_on, camp.ends_on, camp.approval_mode, camp.content_types, camp.max_daily_posts]));
}

/** Owner explicitly authorizes the current campaign policy (account, products, URLs, frequency) and activates it. */
export async function authorizeCampaign(workspaceId: string, campaignId: string, userId: string) {
  return tx(async (c) => {
    const camp = await q1<CampaignRow>(`SELECT * FROM campaigns WHERE id=$1 AND workspace_id=$2 FOR UPDATE`, [campaignId, workspaceId], c);
    if (!camp) throw notFound("Campaign");
    if (camp.status === "STOPPED") throw new AppError("CAMPAIGN_STOPPED", "Stopped campaigns cannot be restarted; create a new one", 409);
    const conn = await q1<{ status: string; confirmed_at: Date | null; provider: string }>(`SELECT status, confirmed_at, provider FROM social_connections WHERE id=$1 AND workspace_id=$2`, [camp.connection_id, workspaceId], c);
    if (!conn || conn.status !== "ACTIVE" || !conn.confirmed_at) throw new AppError("CONNECTION_NOT_READY", "The campaign's LinkedIn account must be connected and confirmed", 409);
    if (!camp.product_ids.length) throw new AppError("NO_PRODUCTS", "Select at least one product", 422);
    const prods = await q<{ name: string; purchase_url: string | null; url_confirmed_at: Date | null; status: string }>(`SELECT name, purchase_url, url_confirmed_at, status FROM products WHERE workspace_id=$1 AND id = ANY($2::uuid[])`, [workspaceId, camp.product_ids], c);
    if (prods.length !== camp.product_ids.length || prods.some((p) => p.status !== "ACTIVE")) throw new AppError("PRODUCT_UNAVAILABLE", "A selected product is missing or archived", 422);
    const unconfirmed = prods.filter((p) => p.purchase_url && !p.url_confirmed_at);
    if (unconfirmed.length) throw new AppError("URL_UNCONFIRMED", `Confirm the purchase URL for: ${unconfirmed.map((p) => p.name).join(", ")}`, 422);
    const fp = await policyFingerprint(c, camp);
    await q(
      `UPDATE campaigns SET status='ACTIVE', authorized_policy_version=policy_version, authorized_at=now(), authorized_by=$2, policy_fingerprint=$3, updated_at=now() WHERE id=$1`,
      [campaignId, userId, fp],
      c,
    );
    await audit({ workspaceId, actor: `user:${userId}`, action: "campaign.authorize", entityType: "campaign", entityId: campaignId, metadata: { policyVersion: camp.policy_version, approvalMode: camp.approval_mode, isMock: conn.provider === "mock" } }, c);
    await resumeBlocked(c, camp);
  });
}

export async function pauseCampaign(workspaceId: string, campaignId: string, userId: string) {
  return tx(async (c) => {
    const r = await q1(`UPDATE campaigns SET status='PAUSED', updated_at=now() WHERE id=$1 AND workspace_id=$2 AND status IN ('ACTIVE','NEEDS_REAUTHORIZATION','DRAFT') RETURNING id`, [campaignId, workspaceId], c);
    if (!r) throw new AppError("INVALID_STATE", "Campaign is not active", 409);
    const inflight = await q1<{ n: number }>(`SELECT count(*)::int n FROM posts WHERE campaign_id=$1 AND status='SENDING'`, [campaignId], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "campaign.pause", entityType: "campaign", entityId: campaignId }, c);
    return { inFlight: inflight?.n ?? 0 };
  });
}

export async function resumeCampaign(workspaceId: string, campaignId: string, userId: string) {
  const camp = await q1<CampaignRow>(`SELECT * FROM campaigns WHERE id=$1 AND workspace_id=$2`, [campaignId, workspaceId]);
  if (!camp) throw notFound("Campaign");
  if (camp.status !== "PAUSED") throw new AppError("INVALID_STATE", "Campaign is not paused", 409);
  if (camp.authorized_policy_version !== camp.policy_version) throw new AppError("REAUTHORIZATION_REQUIRED", "Campaign settings changed; review and authorize again", 409);
  return authorizeCampaign(workspaceId, campaignId, userId);
}

export async function stopCampaign(workspaceId: string, campaignId: string, userId: string) {
  return tx(async (c) => {
    const r = await q1(`UPDATE campaigns SET status='STOPPED', updated_at=now() WHERE id=$1 AND workspace_id=$2 AND status <> 'STOPPED' RETURNING id`, [campaignId, workspaceId], c);
    if (!r) throw notFound("Campaign");
    const pending = await q<{ id: string }>(`SELECT id FROM posts WHERE campaign_id=$1 AND status IN ('DRAFT','AWAITING_APPROVAL','APPROVED','SCHEDULED','QUEUED','RETRY_WAIT','BLOCKED','REAUTH_REQUIRED','MEDIA_READY','RENDERING') FOR UPDATE`, [campaignId], c);
    for (const p of pending) {
      await q(`SELECT graphile_worker.remove_job($1)`, [`publish:${p.id}`], c);
      await transition(c, p.id, "CANCELLED", `user:${userId}`, "Campaign stopped");
    }
    await q(`UPDATE occurrences SET state='CANCELLED', updated_at=now() WHERE campaign_id=$1 AND state IN ('PLANNED','PREPARING','AWAITING_APPROVAL','SCHEDULED')`, [campaignId], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "campaign.stop", entityType: "campaign", entityId: campaignId, metadata: { cancelledPosts: pending.length } }, c);
  });
}

/** Re-schedules posts that were held only because the campaign was paused/unauthorized. */
async function resumeBlocked(c: PoolClient, camp: CampaignRow) {
  const held = await q<{ id: string; scheduled_at: Date }>(
    `SELECT id, scheduled_at FROM posts WHERE campaign_id=$1 AND status='BLOCKED' AND (status_reason LIKE 'CAMPAIGN_%') AND scheduled_at > now() - make_interval(mins => $2) FOR UPDATE`,
    [camp.id, env().SCHEDULE_GRACE_MINUTES],
    c,
  );
  for (const p of held) await schedulePost(c, camp.workspace_id, p.id, p.scheduled_at, "system:campaign_resume");
}

/** Marks a campaign as needing re-authorization after its policy (account, URL, frequency...) changed. */
export async function bumpPolicy(c: PoolClient, campaignId: string, reason: string) {
  const r = await q1<{ workspace_id: string; status: string }>(
    `UPDATE campaigns SET policy_version=policy_version+1, status=CASE WHEN status IN ('ACTIVE','PAUSED') THEN 'NEEDS_REAUTHORIZATION' ELSE status END, updated_at=now()
      WHERE id=$1 RETURNING workspace_id, status`,
    [campaignId],
    c,
  );
  if (r && r.status === "NEEDS_REAUTHORIZATION")
    await notify({ workspaceId: r.workspace_id, severity: "warning", kind: "campaign_reauthorization", message: `Campaign needs re-authorization: ${reason}`, entityType: "campaign", entityId: campaignId }, c);
}

// ------------------------------------------------------------------------------------------------
// Planner: runs every minute in the worker. Idempotent and safe with multiple concurrent planners.
// ------------------------------------------------------------------------------------------------

export async function materializeOccurrences(now = new Date()): Promise<number> {
  const camps = await q<CampaignRow>(`SELECT * FROM campaigns WHERE status='ACTIVE' AND authorized_policy_version = policy_version`);
  let created = 0;
  const to = new Date(now.getTime() + HORIZON_DAYS * 864e5);
  for (const camp of camps) {
    for (const o of computeOccurrences(camp, now, to)) {
      const r = await q(
        `INSERT INTO occurrences(campaign_id, workspace_id, intended_local_date, local_slot, scheduled_at, state) VALUES ($1,$2,$3,$4,$5,'PLANNED')
         ON CONFLICT (campaign_id, intended_local_date, local_slot) DO NOTHING RETURNING id`,
        [camp.id, camp.workspace_id, o.localDate, o.slot, o.at],
      );
      created += r.length;
    }
  }
  return created;
}

/** Claims one due PLANNED occurrence, generates + renders content outside any transaction, then links a post. */
export async function prepareNextOccurrence(now = new Date()): Promise<"prepared" | "none" | "failed"> {
  const occ = await q1<{ id: string; campaign_id: string; workspace_id: string; scheduled_at: Date; intended_local_date: string }>(
    `UPDATE occurrences SET state='PREPARING', updated_at=now()
      WHERE id = (SELECT o.id FROM occurrences o JOIN campaigns c ON c.id=o.campaign_id
                   WHERE o.state='PLANNED' AND c.status='ACTIVE' AND c.authorized_policy_version=c.policy_version
                     AND o.scheduled_at < $1::timestamptz + make_interval(hours => $2) AND o.scheduled_at > $1::timestamptz
                   ORDER BY o.scheduled_at LIMIT 1 FOR UPDATE OF o SKIP LOCKED)
      RETURNING id, campaign_id, workspace_id, scheduled_at, intended_local_date`,
    [now, PREPARE_AHEAD_HOURS],
  );
  if (!occ) return "none";
  const camp = (await q1<CampaignRow>(`SELECT * FROM campaigns WHERE id=$1`, [occ.campaign_id]))!;
  const idx = camp.rotation_index;
  const productId = camp.product_ids[idx % camp.product_ids.length]!;
  const angles = (camp.angle_rotation.filter((a) => (ANGLES as readonly string[]).includes(a)) as Angle[]).length ? (camp.angle_rotation as Angle[]) : [...ANGLES];
  let angle = angles[idx % angles.length]!;
  let selection: Record<string, unknown> = { chosenBy: "rotation" };
  try {
    if (camp.optimization_mode === "learn") {
      const pick = await chooseAngle(camp.workspace_id, angles);
      angle = pick.angle;
      selection = { chosenBy: "thompson", sample: Math.round(pick.sample * 1000) / 1000, armObservations: pick.n };
    }
    const draft = await generateDraft(camp.workspace_id, productId, { angle, variant: Math.floor(idx / angles.length), withGraphic: camp.content_types.includes("image"), avoidSimilar: true });
    draft.generator = { ...draft.generator, selection };
    await tx(async (c) => {
      const o = await q1<{ state: string }>(`SELECT state FROM occurrences WHERE id=$1 FOR UPDATE`, [occ.id], c);
      if (o?.state !== "PREPARING") return;
      const { post } = await createPost(c, {
        workspaceId: camp.workspace_id, connectionId: camp.connection_id, productId, campaignId: camp.id, userId: null, actor: "planner",
        revision: { caption: draft.caption, hashtags: draft.hashtags, mediaAssetId: draft.mediaAssetId, destinationUrl: draft.destinationUrl, source: draft.source, generator: draft.generator },
      });
      await q(`UPDATE posts SET scheduled_at=$2 WHERE id=$1`, [post.id, occ.scheduled_at], c);
      await q(`UPDATE campaigns SET rotation_index=rotation_index+1 WHERE id=$1`, [camp.id], c);
      // Phase I: campaigns under the new model publish automatically only inside an active authorization.
      // Legacy AUTO campaigns (authorized before Phase I, policy-level approval) keep their original behaviour.
      const decision = camp.auto_requires_authorization
        ? await (await import("./autopublish")).checkPost(c, camp, { id: post.id, connectionId: camp.connection_id, caption: draft.caption, hashtags: draft.hashtags, destinationUrl: draft.destinationUrl, mediaAssetId: draft.mediaAssetId, source: draft.source, generator: draft.generator }, occ.scheduled_at, "prepare")
        : null;
      if (decision?.ok || (!camp.auto_requires_authorization && camp.approval_mode === "AUTO")) {
        await approvePost(c, camp.workspace_id, post.id, decision?.ok ? `authorization:${decision.authorizationId}` : `policy:${camp.id}:v${camp.policy_version}`);
        if (decision?.ok) await q(`UPDATE posts SET auto_authorization_id=$2 WHERE id=$1`, [post.id, decision.authorizationId], c);
        await schedulePost(c, camp.workspace_id, post.id, occ.scheduled_at, "planner");
        await q(`UPDATE occurrences SET state='SCHEDULED', post_id=$2, updated_at=now() WHERE id=$1`, [occ.id, post.id], c);
      } else {
        await transition(c, post.id, "AWAITING_APPROVAL", "planner", decision && !decision.ok && decision.authorizationId ? `Needs your approval: ${decision.reason}` : "Campaign requires owner approval");
        await q(`UPDATE occurrences SET state='AWAITING_APPROVAL', post_id=$2, updated_at=now() WHERE id=$1`, [occ.id, post.id], c);
        await notify({ workspaceId: camp.workspace_id, severity: "info", kind: "approval_needed", message: `A post for "${camp.name}" on ${occ.intended_local_date} is ready for your approval.`, entityType: "post", entityId: post.id }, c);
      }
    });
    return "prepared";
  } catch (e) {
    const reason = (e as Error).message.slice(0, 300);
    log("warn", "occurrence preparation failed", { occurrence: occ.id, reason });
    await tx(async (c) => {
      await q(`UPDATE occurrences SET state='FAILED', reason=$2, updated_at=now() WHERE id=$1`, [occ.id, reason], c);
      await notify({ workspaceId: camp.workspace_id, severity: "danger", kind: "content_failed", message: `Could not prepare the ${occ.intended_local_date} post for "${camp.name}": ${reason}`, entityType: "campaign", entityId: camp.id }, c);
    });
    return "failed";
  }
}

/** Marks overdue, unsent occurrences beyond the grace window as MISSED (never catches up a backlog). */
export async function markMissed(now = new Date()): Promise<number> {
  return tx(async (c) => {
    const rows = await q<{ id: string; workspace_id: string; post_id: string | null; intended_local_date: string }>(
      `SELECT id, workspace_id, post_id, intended_local_date FROM occurrences
        WHERE state IN ('PLANNED','PREPARING','AWAITING_APPROVAL') AND scheduled_at < $1::timestamptz - make_interval(mins => $2) FOR UPDATE SKIP LOCKED`,
      [now, env().SCHEDULE_GRACE_MINUTES],
      c,
    );
    for (const r of rows) {
      await q(`UPDATE occurrences SET state='MISSED', reason='Not approved/prepared before the grace window ended', updated_at=now() WHERE id=$1`, [r.id], c);
      if (r.post_id) {
        const p = await q1<{ status: string }>(`SELECT status FROM posts WHERE id=$1 FOR UPDATE`, [r.post_id], c);
        if (p && ["AWAITING_APPROVAL", "DRAFT"].includes(p.status)) await transition(c, r.post_id, "MISSED", "planner", "Not approved before the scheduled time");
      }
      await notify({ workspaceId: r.workspace_id, severity: "warning", kind: "missed_schedule", message: `The ${r.intended_local_date} campaign slot was missed and will not be posted automatically.`, entityType: "occurrence", entityId: r.id }, c);
    }
    // Release preparation claims abandoned by a crashed worker.
    await q(`UPDATE occurrences SET state='PLANNED', updated_at=now() WHERE state='PREPARING' AND updated_at < now() - interval '10 minutes' AND post_id IS NULL`, [], c);
    return rows.length;
  });
}

/** When an owner approves a campaign post, schedule it for its occurrence time. */
export async function scheduleApprovedOccurrencePost(c: PoolClient, workspaceId: string, postId: string, actor: string) {
  const occ = await q1<{ id: string; scheduled_at: Date }>(`SELECT id, scheduled_at FROM occurrences WHERE post_id=$1 FOR UPDATE`, [postId], c);
  if (!occ) return false;
  await schedulePost(c, workspaceId, postId, occ.scheduled_at, actor);
  await q(`UPDATE occurrences SET state='SCHEDULED', updated_at=now() WHERE id=$1`, [occ.id], c);
  return true;
}

export async function runPlannerTick(now = new Date()) {
  const created = await materializeOccurrences(now);
  let prepared = 0;
  for (let i = 0; i < 5; i++) {
    const r = await prepareNextOccurrence(now);
    if (r === "none") break;
    if (r === "prepared") prepared++;
  }
  const missed = await markMissed(now);
  return { created, prepared, missed };
}

export { enqueue };
