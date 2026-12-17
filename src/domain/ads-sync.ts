import { DateTime } from "luxon";
import { q } from "@/lib/db";
import { googleAdsCampaignDaily } from "@/providers/ads/google-ads";
import { readAuth } from "./bots/util";

/** Pulls daily spend/clicks/conversions/value for plans linked to a Google Ads campaign (read-only). */
export async function syncGoogleAds(workspaceId: string, tz: string) {
  const plans = await q<{ id: string; google_ads_campaign_id: string; starts_on: string; ends_on: string }>(
    `SELECT id, google_ads_campaign_id, starts_on, ends_on FROM ad_budget_plans WHERE workspace_id=$1 AND google_ads_campaign_id IS NOT NULL AND starts_on <= current_date`, [workspaceId]);
  if (!plans.length) return { plans: 0, rows: 0 };
  const auth = await readAuth(workspaceId, "google_ads");
  if (!auth) return { plans: plans.length, rows: 0, skipped: "No connected Google Ads account" };
  const customerId = auth.authorUrn.replace("google_ads:customer:", "");
  const today = DateTime.now().setZone(tz).toISODate()!;
  let rows = 0;
  for (const p of plans) {
    const to = p.ends_on < today ? p.ends_on : today;
    for (const d of await googleAdsCampaignDaily(auth, customerId, p.google_ads_campaign_id, p.starts_on, to)) {
      await q(
        `INSERT INTO ad_results(workspace_id, plan_id, period_start, period_end, spend, impressions, clicks, conversions, revenue, source)
         VALUES ($1,$2,$3,$3,$4,$5,$6,$7,$8,'google_ads_api')
         ON CONFLICT (plan_id, period_start, source) WHERE source <> 'owner_entered' DO UPDATE SET spend=EXCLUDED.spend, impressions=EXCLUDED.impressions, clicks=EXCLUDED.clicks, conversions=EXCLUDED.conversions, revenue=EXCLUDED.revenue`,
        [workspaceId, p.id, d.date, d.costMicros / 1e6, d.impressions, d.clicks, Math.round(d.conversions), d.conversionsValue],
      );
      rows++;
    }
  }
  return { plans: plans.length, rows };
}
