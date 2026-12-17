import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";

const money = z.number().positive().max(1e12);
export const PlanInput = z.object({
  name: z.string().trim().min(1).max(120), platform: z.string().trim().min(1).max(60), objective: z.enum(["clicks", "conversions", "reach"]),
  currency: z.string().regex(/^[A-Z]{3}$/), totalBudget: money, startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  benchmarkCpc: money.nullable().default(null), benchmarkCpm: money.nullable().default(null), benchmarkCvr: z.number().positive().max(100).nullable().default(null),
  productPrice: money.nullable().default(null), grossMarginPct: z.number().positive().max(100).nullable().default(null),
  googleAdsCampaignId: z.string().regex(/^\d{1,20}$/).nullable().default(null),
}).refine((b) => b.endsOn >= b.startsOn, "End date must be on or after the start date");

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { plans: await q(`SELECT * FROM ad_budget_plans WHERE workspace_id=$1 ORDER BY created_at DESC`, [ws.id]) };
});

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, PlanInput);
  const r = await q1<{ id: string }>(
    `INSERT INTO ad_budget_plans(workspace_id, name, platform, objective, currency, total_budget, starts_on, ends_on, benchmark_cpc, benchmark_cpm, benchmark_cvr, product_price, gross_margin_pct, google_ads_campaign_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ws.id, b.name, b.platform, b.objective, b.currency, b.totalBudget, b.startsOn, b.endsOn, b.benchmarkCpc, b.benchmarkCpm, b.benchmarkCvr, b.productPrice, b.grossMarginPct, b.googleAdsCampaignId],
  );
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "budget.create", entityType: "ad_budget_plan", entityId: r!.id });
  return { id: r!.id };
});
