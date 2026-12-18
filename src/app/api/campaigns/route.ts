import { IANAZone } from "luxon";
import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { ANGLES } from "@/content/types";

// Base has no defaults so PATCH (partial) only touches fields that were sent.
export const CampaignBase = z.object({
  name: z.string().trim().min(1).max(120),
  goal: z.string().max(300),
  connectionId: z.string().uuid(),
  productIds: z.array(z.string().uuid()).min(1).max(20),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timezone: z.string().refine((t) => IANAZone.isValidZone(t), "Unknown timezone"),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  approvalMode: z.enum(["MANUAL", "AUTO"]),
  contentTypes: z.array(z.enum(["text", "image"])).min(1),
  angleRotation: z.array(z.enum(ANGLES)).min(1),
  maxDailyPosts: z.number().int().min(1).max(3),
  optimizationMode: z.enum(["learn", "rotate"]),
});
export const CampaignInput = CampaignBase.extend({
  goal: CampaignBase.shape.goal.default(""),
  endsOn: CampaignBase.shape.endsOn.default(null),
  approvalMode: CampaignBase.shape.approvalMode.default("MANUAL"),
  contentTypes: CampaignBase.shape.contentTypes.default(["text", "image"]),
  angleRotation: CampaignBase.shape.angleRotation.optional(),
  maxDailyPosts: CampaignBase.shape.maxDailyPosts.default(1),
  optimizationMode: CampaignBase.shape.optimizationMode.default("learn"),
});

export async function assertRefs(workspaceId: string, b: { connectionId?: string; productIds?: string[] }) {
  if (b.connectionId && !(await q1(`SELECT 1 FROM social_connections WHERE workspace_id=$1 AND id=$2`, [workspaceId, b.connectionId])))
    throw new AppError("NOT_FOUND", "Connected account not found", 404);
  if (b.productIds) {
    const n = await q1<{ n: number }>(`SELECT count(*)::int n FROM products WHERE workspace_id=$1 AND id = ANY($2::uuid[]) AND status='ACTIVE'`, [workspaceId, b.productIds]);
    if (n?.n !== new Set(b.productIds).size) throw new AppError("NOT_FOUND", "A selected product was not found", 404);
  }
}

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { campaigns: await q(`SELECT * FROM campaigns WHERE workspace_id=$1 ORDER BY created_at DESC`, [ws.id]) };
});

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, CampaignInput);
  if (b.endsOn && b.endsOn < b.startsOn) throw new AppError("BAD_DATES", "End date is before start date", 422);
  await assertRefs(ws.id, b);
  const c = await q1<{ id: string }>(
    `INSERT INTO campaigns(workspace_id, connection_id, name, goal, product_ids, weekdays, local_time, timezone, starts_on, ends_on, approval_mode, content_types, angle_rotation, max_daily_posts, optimization_mode, auto_requires_authorization)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13, '{book-feature,educational-insight,practical-tip,product-benefit,problem-solution,factual-offer,professional-cta}'::text[]),$14,$15,true) RETURNING id`,
    [ws.id, b.connectionId, b.name, b.goal, b.productIds, [...new Set(b.weekdays)].sort(), b.localTime, b.timezone, b.startsOn, b.endsOn, b.approvalMode, b.contentTypes, b.angleRotation ?? null, b.maxDailyPosts, b.optimizationMode],
  );
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "campaign.create", entityType: "campaign", entityId: c!.id });
  return { id: c!.id };
});
