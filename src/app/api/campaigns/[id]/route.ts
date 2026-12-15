import { authed, body, wsOf } from "@/lib/api";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notFound } from "@/lib/errors";
import { bumpPolicy, computeOccurrences, type CampaignRow } from "@/domain/campaigns";
import { CampaignBase, assertRefs } from "../route";

export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const c = await q1<CampaignRow>(`SELECT * FROM campaigns WHERE workspace_id=$1 AND id=$2`, [ws.id, params.id]);
  if (!c) throw notFound("Campaign");
  const occurrences = await q(`SELECT o.*, p.status AS post_status FROM occurrences o LEFT JOIN posts p ON p.id=o.post_id WHERE o.campaign_id=$1 ORDER BY o.scheduled_at DESC LIMIT 60`, [c.id]);
  const preview = computeOccurrences(c, new Date(), new Date(Date.now() + 14 * 864e5)).slice(0, 7);
  return { campaign: c, occurrences, preview };
});

export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, CampaignBase.partial());
  await assertRefs(ws.id, b);
  return tx(async (c) => {
    const cur = await q1<CampaignRow>(`SELECT * FROM campaigns WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [ws.id, params.id], c);
    if (!cur) throw notFound("Campaign");
    await q(
      `UPDATE campaigns SET name=COALESCE($3,name), goal=COALESCE($4,goal), connection_id=COALESCE($5,connection_id), product_ids=COALESCE($6,product_ids),
         weekdays=COALESCE($7,weekdays), local_time=COALESCE($8,local_time), timezone=COALESCE($9,timezone), starts_on=COALESCE($10,starts_on),
         ends_on=CASE WHEN $11::boolean THEN $12::date ELSE ends_on END, approval_mode=COALESCE($13,approval_mode), content_types=COALESCE($14,content_types),
         angle_rotation=COALESCE($15,angle_rotation), max_daily_posts=COALESCE($16,max_daily_posts), optimization_mode=COALESCE($17,optimization_mode), updated_at=now()
       WHERE id=$1 AND workspace_id=$2`,
      [cur.id, ws.id, b.name ?? null, b.goal ?? null, b.connectionId ?? null, b.productIds ?? null, b.weekdays ?? null, b.localTime ?? null, b.timezone ?? null,
        b.startsOn ?? null, b.endsOn !== undefined, b.endsOn ?? null, b.approvalMode ?? null, b.contentTypes ?? null, b.angleRotation ?? null, b.maxDailyPosts ?? null, b.optimizationMode ?? null],
      c,
    );
    const policyFields = ["connectionId", "productIds", "weekdays", "localTime", "timezone", "startsOn", "endsOn", "approvalMode", "contentTypes", "maxDailyPosts"];
    if (Object.keys(b).some((k) => policyFields.includes(k))) await bumpPolicy(c, cur.id, "campaign settings were edited");
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "campaign.update", entityType: "campaign", entityId: cur.id, metadata: { fields: Object.keys(b) } }, c);
    return { ok: true };
  });
});
