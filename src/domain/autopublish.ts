import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx, type Queryable } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit, notify } from "@/lib/audit";
import { ANGLES } from "@/content/types";
import { checkCaption } from "@/content/validate";
import { computeOccurrences, policyFingerprint, type CampaignRow } from "./campaigns";
import { loadBrand } from "./content";
import { transition } from "./posts";

/**
 * Controlled autonomous publishing (MVP 4 Phase I).
 * A campaign publishes without per-post approval only while it has an ACTIVE authorization, and only for posts that fall
 * entirely inside it: allowed accounts and platforms, content categories (angles) and types, daily/weekly volume, the
 * local time window, the authorization period and the content-safety checks. The same checks run when the post is
 * prepared and again immediately before sending. Material changes (campaign policy, product facts or URLs) stop it until
 * the owner renews it. Paid advertising is never part of this: it has no ad-spend permission at all.
 */
export const SAFETY = ["facts_only", "brand_rules", "confirmed_links", "licensed_media"] as const;
export const SAFETY_LABEL: Record<(typeof SAFETY)[number], string> = {
  facts_only: "Only text generated from the product's approved facts (no manual or free-form claims)",
  brand_rules: "Caption passes the brand's forbidden-claims and length rules",
  confirmed_links: "Links only to confirmed product URLs",
  licensed_media: "Only media with confirmed usage rights",
};
// Platforms whose rules require the creator to confirm every post individually are excluded.
const NEEDS_INDIVIDUAL_CONSENT: Record<string, string> = {
  tiktok: "TikTok's Content Posting API guidelines require the creator to review and confirm each post",
};
export const MAX_DAYS = 90;

export const AuthorizationInput = z.object({
  connectionIds: z.array(z.string().uuid()).min(1).max(10),
  angles: z.array(z.enum(ANGLES)).min(1),
  contentTypes: z.array(z.enum(["text", "image"])).min(1),
  maxDaily: z.number().int().min(1).max(10),
  maxWeekly: z.number().int().min(1).max(50),
  windowStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  windowEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  days: z.number().int().min(1).max(MAX_DAYS),
  aiCostLimitUsd: z.number().min(0).max(10000).nullable().default(null),
  safety: z.array(z.enum(SAFETY)),
  confirm: z.literal(true, { message: "Confirm that you reviewed the preview" }),
}).strict();

export type AuthRow = { id: string; workspace_id: string; campaign_id: string; connection_ids: string[]; angles: string[]; content_types: string[]; max_daily: number; max_weekly: number;
  window_start: string; window_end: string; timezone: string; starts_at: Date; expires_at: Date; ai_cost_limit_usd: string | null; safety: string[]; policy_version: number;
  policy_fingerprint: string; status: string; status_reason: string | null; created_by: string; created_at: Date; updated_at: Date };

async function campaignFor(c: Queryable | undefined, workspaceId: string, campaignId: string) {
  const camp = await q1<CampaignRow & { policy_fingerprint: string | null }>(`SELECT * FROM campaigns WHERE id=$1 AND workspace_id=$2`, [campaignId, workspaceId], c as never);
  if (!camp) throw notFound("Campaign");
  return camp;
}

async function validate(workspaceId: string, camp: CampaignRow, i: z.infer<typeof AuthorizationInput>) {
  if (camp.status !== "ACTIVE" || camp.authorized_policy_version !== camp.policy_version) throw new AppError("CAMPAIGN_NOT_AUTHORIZED", "Authorize and activate the campaign first", 409);
  if (i.windowStart >= i.windowEnd) throw new AppError("BAD_WINDOW", "The publishing window must end after it starts (same day)", 422);
  if (i.maxWeekly < i.maxDaily) throw new AppError("BAD_VOLUME", "The weekly limit cannot be below the daily limit", 422);
  if (i.maxDaily > camp.max_daily_posts) throw new AppError("BAD_VOLUME", `The campaign itself allows at most ${camp.max_daily_posts} post(s) a day`, 422);
  if (SAFETY.some((s) => !i.safety.includes(s))) throw new AppError("SAFETY_REQUIRED", "All content-safety requirements must stay on for autonomous publishing", 422);
  if (!i.connectionIds.includes(camp.connection_id)) throw new AppError("ACCOUNT_NOT_INCLUDED", "Include the campaign's own account", 422);
  const conns = await q<{ id: string; provider: string; status: string; confirmed_at: Date | null }>(`SELECT id, provider, status, confirmed_at FROM social_connections WHERE workspace_id=$1 AND id = ANY($2::uuid[])`, [workspaceId, i.connectionIds]);
  if (conns.length !== new Set(i.connectionIds).size) throw notFound("Connected account");
  for (const c of conns) {
    if (c.status !== "ACTIVE" || !c.confirmed_at) throw new AppError("CONNECTION_NOT_READY", "Every authorized account must be connected and confirmed", 409);
    if (NEEDS_INDIVIDUAL_CONSENT[c.provider]) throw new AppError("INDIVIDUAL_CONSENT_REQUIRED", NEEDS_INDIVIDUAL_CONSENT[c.provider]!, 422);
  }
  const notInCampaign = i.contentTypes.filter((t) => !camp.content_types.includes(t));
  if (notInCampaign.length) throw new AppError("BAD_CONTENT_TYPE", `The campaign does not produce: ${notInCampaign.join(", ")}`, 422);
  const expires = DateTime.now().plus({ days: i.days });
  if (camp.ends_on && expires > DateTime.fromISO(camp.ends_on, { zone: camp.timezone }).endOf("day")) throw new AppError("BEYOND_CAMPAIGN", "The authorization cannot outlast the campaign's end date", 422);
  return expires.toJSDate();
}

/** What would happen in the next 7 days under the proposed authorization. Read-only. */
export async function previewAuthorization(workspaceId: string, campaignId: string, raw: unknown) {
  const i = AuthorizationInput.omit({ confirm: true }).parse(raw);
  const camp = await campaignFor(undefined, workspaceId, campaignId);
  const issues: string[] = [];
  try { await validate(workspaceId, camp, { ...i, confirm: true }); } catch (e) { issues.push((e as Error).message); }
  const from = new Date(), to = new Date(Date.now() + 7 * 86400_000);
  const slots = computeOccurrences(camp, from, to);
  let day = "", perDay = 0, week = 0;
  const rows = slots.map((s) => {
    const local = DateTime.fromJSDate(s.at, { zone: camp.timezone });
    if (local.toISODate() !== day) { day = local.toISODate()!; perDay = 0; }
    const hm = local.toFormat("HH:mm");
    let outcome: "auto" | "approval" = "auto"; let reason = "Inside the authorization";
    if (hm < i.windowStart || hm >= i.windowEnd) { outcome = "approval"; reason = `Outside ${i.windowStart}–${i.windowEnd}`; }
    else if (perDay >= i.maxDaily) { outcome = "approval"; reason = "Over the daily limit"; }
    else if (week >= i.maxWeekly) { outcome = "approval"; reason = "Over the weekly limit"; }
    if (outcome === "auto") { perDay++; week++; }
    return { at: s.at.toISOString(), local: local.toFormat("ccc d LLL HH:mm"), outcome, reason };
  });
  return { issues, slots: rows, note: "Each post is still generated from approved facts and checked again just before it is sent; anything outside these limits waits for your approval." };
}

export async function createAuthorization(workspaceId: string, userId: string, campaignId: string, raw: unknown) {
  const i = AuthorizationInput.parse(raw);
  return tx(async (c) => {
    const camp = await q1<CampaignRow & { policy_fingerprint: string | null }>(`SELECT * FROM campaigns WHERE id=$1 AND workspace_id=$2 FOR UPDATE`, [campaignId, workspaceId], c);
    if (!camp) throw notFound("Campaign");
    const expiresAt = await validate(workspaceId, camp, i);
    const fp = await policyFingerprint(c, camp);
    await q(`UPDATE publishing_authorizations SET status='superseded', status_reason='Replaced by a new authorization', updated_at=now() WHERE campaign_id=$1 AND status IN ('active','paused')`, [campaignId], c);
    const r = await q1<{ id: string }>(
      `INSERT INTO publishing_authorizations(workspace_id, campaign_id, connection_ids, angles, content_types, max_daily, max_weekly, window_start, window_end, timezone, expires_at, ai_cost_limit_usd, safety, policy_version, policy_fingerprint, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [workspaceId, campaignId, i.connectionIds, i.angles, i.contentTypes, i.maxDaily, i.maxWeekly, i.windowStart, i.windowEnd, camp.timezone, expiresAt, i.aiCostLimitUsd, i.safety, camp.policy_version, fp, userId], c);
    await q(`UPDATE campaigns SET auto_requires_authorization=true WHERE id=$1`, [campaignId], c);
    if (i.aiCostLimitUsd !== null)
      await q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, monthly_cost_usd) VALUES ($1,'campaign',$2,$3) ON CONFLICT (COALESCE(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, scope_key) DO UPDATE SET monthly_cost_usd=EXCLUDED.monthly_cost_usd`, [workspaceId, campaignId, i.aiCostLimitUsd], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "autopublish.authorize", entityType: "campaign", entityId: campaignId,
      metadata: { authorizationId: r!.id, accounts: i.connectionIds.length, maxDaily: i.maxDaily, maxWeekly: i.maxWeekly, window: `${i.windowStart}-${i.windowEnd}`, expiresAt, angles: i.angles, aiCostLimitUsd: i.aiCostLimitUsd } }, c);
    return { id: r!.id, expiresAt };
  });
}

export async function currentAuthorization(c: Queryable | undefined, campaignId: string) {
  return q1<AuthRow>(`SELECT * FROM publishing_authorizations WHERE campaign_id=$1 ORDER BY created_at DESC LIMIT 1`, [campaignId], c as never);
}
export const listAuthorizations = (workspaceId: string, campaignId: string) =>
  q<AuthRow>(`SELECT * FROM publishing_authorizations WHERE workspace_id=$1 AND campaign_id=$2 ORDER BY created_at DESC LIMIT 20`, [workspaceId, campaignId]);

/** Returns posts approved under an authorization (not yet sent) to the owner's approval queue. */
async function returnToOwner(c: PoolClient, authId: string, reason: string, exceptPostId: string | null = null) {
  const posts = await q<{ id: string }>(
    `SELECT id FROM posts WHERE auto_authorization_id=$1 AND status IN ('APPROVED','SCHEDULED') AND id IS DISTINCT FROM $2::uuid FOR UPDATE`, [authId, exceptPostId], c);
  for (const p of posts) {
    await q(`SELECT graphile_worker.remove_job($1)`, [`publish:${p.id}`], c);
    await q(`UPDATE posts SET approved_revision_id=NULL, auto_authorization_id=NULL WHERE id=$1`, [p.id], c);
    await transition(c, p.id, "AWAITING_APPROVAL", "system:autopublish", reason);
    await q(`UPDATE occurrences SET state='AWAITING_APPROVAL', updated_at=now() WHERE post_id=$1 AND state='SCHEDULED'`, [p.id], c);
  }
  return posts.length;
}

async function setStatus(c: PoolClient, a: AuthRow, status: string, reason: string, actor: string, exceptPostId: string | null = null) {
  await q(`UPDATE publishing_authorizations SET status=$2, status_reason=$3, updated_at=now() WHERE id=$1`, [a.id, status, reason], c);
  const returned = status === "active" ? 0 : await returnToOwner(c, a.id, `Autonomous publishing ${status.replace("_", " ")}: ${reason}`, exceptPostId);
  await audit({ workspaceId: a.workspace_id, actor, action: `autopublish.${status}`, entityType: "campaign", entityId: a.campaign_id, metadata: { authorizationId: a.id, reason, returnedToApproval: returned } }, c);
  if (actor.startsWith("system")) await notify({ workspaceId: a.workspace_id, severity: "warning", kind: "autopublish_stopped", message: `Autonomous publishing ${status.replace("_", " ")}: ${reason}. ${returned} scheduled post(s) now wait for your approval.`, entityType: "campaign", entityId: a.campaign_id }, c);
  return returned;
}

export async function controlAuthorization(workspaceId: string, userId: string, campaignId: string, action: "pause" | "resume" | "revoke" | "emergency_stop", actorName?: string) {
  return tx(async (c) => {
    const a = await q1<AuthRow>(`SELECT * FROM publishing_authorizations WHERE workspace_id=$1 AND campaign_id=$2 AND status IN ('active','paused') FOR UPDATE`, [workspaceId, campaignId], c);
    if (!a) throw new AppError("NO_AUTHORIZATION", "This campaign has no open autonomous-publishing authorization", 409);
    const actor = actorName ?? `user:${userId}`;
    if (action === "pause") { if (a.status !== "active") throw new AppError("INVALID_STATE", "Already paused", 409); return { returned: await setStatus(c, a, "paused", actorName ? `Paused by ${actorName}` : "Paused by owner", actor) }; }
    if (action === "resume") {
      if (a.status !== "paused") throw new AppError("INVALID_STATE", "Not paused", 409);
      const check = await stillValid(c, a);
      if (check) throw new AppError("RENEWAL_REQUIRED", `Cannot resume: ${check}. Create a new authorization.`, 409);
      return { returned: await setStatus(c, a, "active", "Resumed by owner", actor) };
    }
    const returned = await setStatus(c, a, "revoked", action === "emergency_stop" ? "Emergency stop by owner" : "Revoked by owner", actor);
    if (action === "emergency_stop") {
      await q(`UPDATE campaigns SET status='PAUSED', updated_at=now() WHERE id=$1 AND status='ACTIVE'`, [campaignId], c);
      await audit({ workspaceId, actor, action: "campaign.pause", entityType: "campaign", entityId: campaignId, metadata: { via: "autopublish_emergency_stop" } }, c);
    }
    return { returned };
  });
}

/** Material/expiry checks shared by every decision. Returns a reason when the authorization no longer holds. */
async function stillValid(c: Queryable, a: AuthRow, now = new Date()): Promise<string | null> {
  if (now >= a.expires_at) return "the authorization period ended";
  const camp = await q1<CampaignRow>(`SELECT * FROM campaigns WHERE id=$1`, [a.campaign_id], c as never);
  if (!camp || camp.status !== "ACTIVE") return "the campaign is not active";
  if (camp.policy_version !== a.policy_version || camp.authorized_policy_version !== camp.policy_version) return "the campaign settings changed";
  if ((await policyFingerprint(c as PoolClient, camp)) !== a.policy_fingerprint) return "product facts, links or campaign settings changed";
  return null;
}

type Decision = { ok: true; authorizationId: string } | { ok: false; reason: string; authorizationId: string | null };

/**
 * Decides whether one campaign post may publish without the owner's individual approval.
 * stage "prepare": at generation; stage "send": immediately before the external call (also counts sends at `at`).
 */
export async function checkPost(c: PoolClient, camp: Pick<CampaignRow, "id" | "workspace_id" | "connection_id" | "timezone">, post: { id: string; connectionId: string; caption: string; hashtags: string[]; destinationUrl: string | null; mediaAssetId: string | null; source: string; generator: Record<string, unknown> }, at: Date, _stage: "prepare" | "send"): Promise<Decision> {
  const a = await q1<AuthRow>(`SELECT * FROM publishing_authorizations WHERE campaign_id=$1 AND status IN ('active','paused') FOR UPDATE`, [camp.id], c);
  if (!a) return { ok: false, reason: "No active autonomous-publishing authorization", authorizationId: null };
  if (a.status === "paused") return { ok: false, reason: "Autonomous publishing is paused", authorizationId: a.id };
  const invalid = await stillValid(c, a);
  if (invalid) {
    const status = invalid.includes("period") ? "expired" : "needs_renewal";
    await setStatus(c, a, status, invalid, "system:autopublish", post.id);
    return { ok: false, reason: `Authorization ${status.replace("_", " ")}: ${invalid}`, authorizationId: a.id };
  }
  if (at >= a.expires_at || at < a.starts_at) return { ok: false, reason: "Outside the authorization period", authorizationId: a.id };
  const conn = await q1<{ provider: string; status: string }>(`SELECT provider, status FROM social_connections WHERE id=$1`, [post.connectionId], c);
  if (!a.connection_ids.includes(post.connectionId) || !conn || conn.status !== "ACTIVE") return { ok: false, reason: "Account not covered by the authorization", authorizationId: a.id };
  if (NEEDS_INDIVIDUAL_CONSENT[conn.provider]) return { ok: false, reason: NEEDS_INDIVIDUAL_CONSENT[conn.provider]!, authorizationId: a.id };
  const angle = String(post.generator.angle ?? "");
  if (!a.angles.includes(angle)) return { ok: false, reason: `Content category "${angle || "unknown"}" is not authorized`, authorizationId: a.id };
  const type = post.mediaAssetId ? "image" : "text";
  if (!a.content_types.includes(type)) return { ok: false, reason: `Content type "${type}" is not authorized`, authorizationId: a.id };
  // Safety requirements.
  if (!["template", "ai"].includes(post.source) || post.generator.factsVersion === undefined) return { ok: false, reason: "Only content generated from approved facts can publish automatically", authorizationId: a.id };
  const brand = await loadBrand(camp.workspace_id);
  const cc = checkCaption(post.caption, post.hashtags, post.destinationUrl, brand.forbiddenClaims);
  if (!cc.ok) return { ok: false, reason: `Content check failed: ${cc.errors.join("; ")}`, authorizationId: a.id };
  // Time window in the campaign's zone.
  const local = DateTime.fromJSDate(at, { zone: a.timezone });
  const hm = local.toFormat("HH:mm");
  if (hm < a.window_start.slice(0, 5) || hm >= a.window_end.slice(0, 5)) return { ok: false, reason: `Outside the publishing window ${a.window_start.slice(0, 5)}–${a.window_end.slice(0, 5)}`, authorizationId: a.id };
  // Volume: posts approved under this authorization on that local day / in the 7 days ending then (excluding this post).
  const counts = await q1<{ day: number; week: number }>(
    `SELECT count(*) FILTER (WHERE (COALESCE(p.scheduled_at, p.created_at) AT TIME ZONE $3)::date = ($4::timestamptz AT TIME ZONE $3)::date)::int AS day,
            count(*) FILTER (WHERE COALESCE(p.scheduled_at, p.created_at) > $4::timestamptz - interval '7 days' AND COALESCE(p.scheduled_at, p.created_at) <= $4::timestamptz + interval '1 day')::int AS week
       FROM posts p
      WHERE p.campaign_id=$1 AND p.id<>$2 AND p.auto_authorization_id=$5 AND p.status IN ('APPROVED','SCHEDULED','QUEUED','RENDERING','MEDIA_READY','SENDING','RETRY_WAIT','PROVIDER_ACCEPTED','VERIFIED','NEEDS_RECONCILIATION')`,
    [camp.id, post.id, a.timezone, at, a.id], c);
  if ((counts?.day ?? 0) >= a.max_daily) return { ok: false, reason: "Daily limit for autonomous posts reached", authorizationId: a.id };
  if ((counts?.week ?? 0) >= a.max_weekly) return { ok: false, reason: "Weekly limit for autonomous posts reached", authorizationId: a.id };
  return { ok: true, authorizationId: a.id };
}

/** Hourly maintenance: expire authorizations whose period ended and hand their unsent posts back to the owner. */
export async function expireAuthorizations(now = new Date()) {
  const due = await q<AuthRow>(`SELECT * FROM publishing_authorizations WHERE status IN ('active','paused') AND expires_at <= $1`, [now]);
  for (const a of due) await tx((c) => setStatus(c, a, "expired", "the authorization period ended", "system:autopublish"));
  return due.length;
}
