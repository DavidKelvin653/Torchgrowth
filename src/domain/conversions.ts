import { createHmac } from "node:crypto";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { randomToken, safeEqual } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { validatePurchaseUrl } from "@/lib/urls";

/** First-party tracked links: Torch short links that count clicks (no IP or personal data stored). */
export async function createTrackedLink(workspaceId: string, userId: string, i: { destinationUrl: string; label?: string; productId?: string | null; postId?: string | null; platform?: string | null; campaignId?: string | null; appendClickId?: boolean }, actorName?: string) {
  if (i.campaignId && !(await q1(`SELECT 1 FROM campaigns WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.campaignId]))) throw notFound("Campaign");
  const url = validatePurchaseUrl(i.destinationUrl);
  if (i.productId && !(await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.productId]))) throw notFound("Product");
  if (i.postId && !(await q1(`SELECT 1 FROM posts WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.postId]))) throw notFound("Post");
  const code = randomToken(6).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8);
  const r = await q1<{ id: string; code: string }>(
    `INSERT INTO tracked_links(workspace_id, code, destination_url, label, product_id, post_id, platform, campaign_id, append_click_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, code`,
    [workspaceId, code, url, (i.label ?? "").slice(0, 120), i.productId ?? null, i.postId ?? null, i.platform ?? null, i.campaignId ?? null, i.appendClickId ?? false],
  );
  await audit({ workspaceId, actor: actorName ?? `user:${userId}`, action: "link.create", entityType: "tracked_link", entityId: r!.id });
  return { id: r!.id, code: r!.code, shortUrl: `${env().APP_BASE_URL.replace(/\/$/, "")}/r/${r!.code}` };
}

export function deviceClass(ua: string | null): "mobile" | "desktop" | "bot" | "unknown" {
  if (!ua) return "unknown";
  if (/bot|crawler|spider|preview|facebookexternalhit|linkedinbot|slurp|curl|wget/i.test(ua)) return "bot";
  return /mobile|android|iphone|ipad/i.test(ua) ? "mobile" : "desktop";
}

/** Resolves a short link and records the click. Returns the destination (never a user-supplied URL). */
export async function resolveClick(code: string, referrer: string | null, ua: string | null): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(code)) return null;
  const l = await q1<{ id: string; destination_url: string; append_click_id: boolean; campaign_ref: string | null }>(
    `SELECT l.id, l.destination_url, l.append_click_id, COALESCE(c.ref, pc.ref) campaign_ref FROM tracked_links l
       LEFT JOIN campaigns c ON c.id=l.campaign_id LEFT JOIN posts p ON p.id=l.post_id LEFT JOIN campaigns pc ON pc.id=p.campaign_id WHERE l.code=$1`, [code]);
  if (!l) return null;
  let refHost: string | null;
  try { refHost = referrer ? new URL(referrer).hostname.slice(0, 120) : null; } catch { refHost = null; }
  const device = deviceClass(ua);
  // Click ids only for human clicks on links where the owner asked for them; previews and bots get the plain destination.
  const token = l.append_click_id && device !== "bot" ? randomToken(12).replace(/[^A-Za-z0-9_-]/g, "") : null;
  await q(`INSERT INTO link_clicks(link_id, referrer_host, device, click_token) VALUES ($1,$2,$3,$4)`, [l.id, refHost, device, token]);
  if (!token) return l.destination_url;
  const u = new URL(l.destination_url);
  u.searchParams.set("tg_click", token);
  if (l.campaign_ref) u.searchParams.set("tg_campaign", l.campaign_ref);
  return u.toString();
}

export const EVENT_TYPES = ["registration", "app_download", "trial", "purchase", "subscription", "lead", "other"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type Touch = { clickId?: string | null; linkCode?: string | null; at?: string | Date | null };

/**
 * Records a conversion. Attribution basis: a click id that matches a recorded click (verified, click level), a link code
 * reported with the conversion (verified, link level), the owner's own entry, or none. Optional earlier touches build a
 * journey for multi-touch models; touches given only as link codes are reported, not matched to a click.
 */
export async function recordConversion(workspaceId: string, i: { occurredAt: Date; revenue?: number | null; currency?: string | null; linkCode?: string | null; clickId?: string | null; productId?: string | null; externalRef?: string | null;
  eventType?: EventType; campaignRef?: string | null; campaignId?: string | null; touches?: Touch[]; source: "owner_entered" | "webhook" }, actor: string) {
  const byClick = async (token: string) => q1<{ id: string; product_id: string | null; clicked_at: Date }>(
    `SELECT l.id, l.product_id, c.clicked_at FROM link_clicks c JOIN tracked_links l ON l.id=c.link_id WHERE l.workspace_id=$1 AND c.click_token=$2`, [workspaceId, token]);
  const byCode = async (code: string) => q1<{ id: string; product_id: string | null }>(`SELECT id, product_id FROM tracked_links WHERE workspace_id=$1 AND code=$2`, [workspaceId, code]);
  const click = i.clickId ? await byClick(i.clickId) : null;
  if (i.clickId && !click) throw notFound("Click id");
  const link = click ?? (i.linkCode ? await byCode(i.linkCode) : null);
  if (i.linkCode && !link) throw notFound("Tracked link");
  const basis = click ? "click_id" : link ? (i.source === "owner_entered" ? "owner_entered" : "link_code") : "none";
  let campaignId = i.campaignId ?? null;
  if (i.campaignRef) { const c = await q1<{ id: string }>(`SELECT id FROM campaigns WHERE workspace_id=$1 AND ref=$2`, [workspaceId, i.campaignRef]); if (!c) throw notFound("Campaign"); campaignId = c.id; }
  if (campaignId && !(await q1(`SELECT 1 FROM campaigns WHERE workspace_id=$1 AND id=$2`, [workspaceId, campaignId]))) throw notFound("Campaign");
  if (!campaignId && link) campaignId = (await q1<{ id: string | null }>(`SELECT COALESCE(l.campaign_id, p.campaign_id) id FROM tracked_links l LEFT JOIN posts p ON p.id=l.post_id WHERE l.id=$1`, [link.id]))?.id ?? null;
  // Journey: earlier touches (oldest first), then the converting touch.
  const journey: { linkId: string; at: Date; verified: boolean }[] = [];
  for (const t of (i.touches ?? []).slice(0, 19)) {
    if (t.clickId) { const c = await byClick(t.clickId); if (!c) throw notFound("Click id in touches"); journey.push({ linkId: c.id, at: c.clicked_at, verified: true }); }
    else if (t.linkCode) { const l = await byCode(t.linkCode); if (!l) throw notFound("Link code in touches"); if (!t.at) throw new AppError("TOUCH_TIME", "Touches given as link codes need a time", 422); journey.push({ linkId: l.id, at: new Date(t.at), verified: false }); }
  }
  if (link) journey.push({ linkId: link.id, at: click?.clicked_at ?? i.occurredAt, verified: Boolean(click) });
  if (journey.some((t) => t.at > i.occurredAt)) throw new AppError("TOUCH_AFTER_CONVERSION", "A touch cannot be later than the conversion", 422);
  journey.sort((a, b) => +a.at - +b.at);
  return tx(async (c) => {
    const r = await q1<{ id: string }>(
      `INSERT INTO conversions(workspace_id, link_id, product_id, occurred_at, revenue, currency, source, external_ref, event_type, campaign_id, attribution_basis) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (workspace_id, external_ref) DO NOTHING RETURNING id`,
      [workspaceId, link?.id ?? null, i.productId ?? link?.product_id ?? null, i.occurredAt, i.revenue ?? null, i.currency ?? null, i.source, i.externalRef ?? null, i.eventType ?? "purchase", campaignId, basis], c);
    if (r) {
      for (const [k, t] of journey.entries()) await q(`INSERT INTO conversion_touches(conversion_id, position, link_id, touched_at, verified) VALUES ($1,$2,$3,$4,$5)`, [r.id, k, t.linkId, t.at, t.verified], c);
      await audit({ workspaceId, actor, action: "conversion.record", entityType: "conversion", entityId: r.id, metadata: { source: i.source, eventType: i.eventType ?? "purchase", basis, touches: journey.length } }, c);
    }
    return { id: r?.id ?? null, duplicate: !r, attributionBasis: basis };
  });
}

/** Webhook signature: hex HMAC-SHA256 of the raw body with CONVERSION_WEBHOOK_SECRET, sent as X-Torch-Signature: sha256=<hex>. */
export function verifyWebhookSignature(raw: string, header: string | null): boolean {
  const secret = env().CONVERSION_WEBHOOK_SECRET;
  if (!secret || !header?.startsWith("sha256=")) return false;
  return safeEqual(header.slice(7), createHmac("sha256", secret).update(raw).digest("hex"));
}

export async function conversionStats(workspaceId: string, days = 30) {
  const links = await q<{ id: string; code: string; label: string; destination_url: string; platform: string | null; post_id: string | null; clicks: number; human_clicks: number; conversions: number; revenue: string | null }>(
    `SELECT l.id, l.code, l.label, l.destination_url, l.platform, l.post_id,
            (SELECT count(*)::int FROM link_clicks c WHERE c.link_id=l.id AND c.clicked_at > now() - make_interval(days => $2)) clicks,
            (SELECT count(*)::int FROM link_clicks c WHERE c.link_id=l.id AND c.device <> 'bot' AND c.clicked_at > now() - make_interval(days => $2)) human_clicks,
            (SELECT count(*)::int FROM conversions v WHERE v.link_id=l.id AND v.occurred_at > now() - make_interval(days => $2)) conversions,
            (SELECT sum(revenue)::text FROM conversions v WHERE v.link_id=l.id AND v.occurred_at > now() - make_interval(days => $2)) revenue
       FROM tracked_links l WHERE l.workspace_id=$1 ORDER BY l.created_at DESC`,
    [workspaceId, days],
  );
  const totals = await q1<{ conversions: number; revenue: string | null; unattributed: number }>(
    `SELECT count(*)::int conversions, sum(revenue)::text revenue, count(*) FILTER (WHERE link_id IS NULL)::int unattributed FROM conversions WHERE workspace_id=$1 AND occurred_at > now() - make_interval(days => $2)`,
    [workspaceId, days]);
  return {
    links: links.map((l) => ({ ...l, revenue: l.revenue === null ? null : Number(l.revenue), conversionRate: l.human_clicks ? l.conversions / l.human_clicks : null })),
    totals: { conversions: totals?.conversions ?? 0, revenue: totals?.revenue ? Number(totals.revenue) : 0, unattributed: totals?.unattributed ?? 0 },
  };
}
