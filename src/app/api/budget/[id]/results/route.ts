import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q, q1 } from "@/lib/db";
import { notFound } from "@/lib/errors";

const int = z.number().int().min(0).max(2_000_000_000).nullable().default(null);

// Real results copied from the owner's ad platform reports. Never estimated.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    spend: z.number().min(0).max(1e12), impressions: int, clicks: int, conversions: int, revenue: z.number().min(0).max(1e12).nullable().default(null),
  }).refine((x) => x.periodEnd >= x.periodStart, "Period end is before start"));
  if (!(await q1(`SELECT 1 FROM ad_budget_plans WHERE workspace_id=$1 AND id=$2`, [ws.id, params.id]))) throw notFound("Budget plan");
  await q(`INSERT INTO ad_results(workspace_id, plan_id, period_start, period_end, spend, impressions, clicks, conversions, revenue, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [ws.id, params.id, b.periodStart, b.periodEnd, b.spend, b.impressions, b.clicks, b.conversions, b.revenue, user.id]);
  return { ok: true };
});
