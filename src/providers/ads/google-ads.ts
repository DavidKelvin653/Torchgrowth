import { AppError } from "@/lib/errors";
import { GOOGLE_ADS_VERSION, googleAdsBase, googleAdsHeaders } from "../oauth";
import type { ConnectionAuth } from "../types";

/**
 * Google Ads API, READ-ONLY. Uses googleAds:searchStream (GAQL). This module deliberately has no
 * mutate call: Torch Growth never creates, edits, funds or launches ads. Field names follow the Google
 * Ads Query Language reference (not part of the discovery document; verify with your account).
 */
export type DailyAdRow = { date: string; costMicros: number; impressions: number; clicks: number; conversions: number; conversionsValue: number };

async function searchStream(auth: ConnectionAuth, customerId: string, query: string) {
  if (!/^\d{10}$/.test(customerId)) throw new AppError("BAD_CUSTOMER_ID", "Google Ads customer ID must be 10 digits", 422);
  const res = await fetch(`${googleAdsBase()}/${GOOGLE_ADS_VERSION}/customers/${customerId}/googleAds:searchStream`, {
    method: "POST", headers: { ...googleAdsHeaders(auth.accessToken), "Content-Type": "application/json" }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(60000),
  });
  if (res.status === 401) throw new AppError("REAUTH_REQUIRED", "Google Ads rejected the token", 401);
  if (!res.ok) throw new AppError("GOOGLE_ADS_ERROR", `Google Ads reporting failed (${res.status})`, 502);
  const batches = (await res.json()) as { results?: Record<string, Record<string, unknown>>[] }[];
  return batches.flatMap((b) => b.results ?? []);
}

export async function listGoogleAdsCampaigns(auth: ConnectionAuth, customerId: string) {
  const rows = await searchStream(auth, customerId, "SELECT campaign.id, campaign.name, campaign.status FROM campaign ORDER BY campaign.name");
  return rows.map((r) => ({ id: String(r.campaign?.id ?? ""), name: String(r.campaign?.name ?? ""), status: String(r.campaign?.status ?? "") }));
}

export async function googleAdsCampaignDaily(auth: ConnectionAuth, customerId: string, campaignId: string, from: string, to: string): Promise<DailyAdRow[]> {
  if (!/^\d{1,20}$/.test(campaignId) || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new AppError("BAD_QUERY", "Invalid campaign or date range", 422);
  const rows = await searchStream(auth, customerId,
    `SELECT segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value FROM campaign WHERE campaign.id = ${campaignId} AND segments.date BETWEEN '${from}' AND '${to}'`);
  return rows.map((r) => ({
    date: String(r.segments?.date), costMicros: Number(r.metrics?.costMicros ?? 0), impressions: Number(r.metrics?.impressions ?? 0),
    clicks: Number(r.metrics?.clicks ?? 0), conversions: Number(r.metrics?.conversions ?? 0), conversionsValue: Number(r.metrics?.conversionsValue ?? 0),
  }));
}
