import { createHmac } from "node:crypto";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { notFound } from "@/lib/errors";
import { randomToken, safeEqual } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { validatePurchaseUrl } from "@/lib/urls";

/** First-party tracked links: Torch short links that count clicks (no IP or personal data stored). */
export async function createTrackedLink(workspaceId: string, userId: string, i: { destinationUrl: string; label?: string; productId?: string | null; postId?: string | null; platform?: string | null }, actorName?: string) {
  const url = validatePurchaseUrl(i.destinationUrl);
  if (i.productId && !(await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.productId]))) throw notFound("Product");
  if (i.postId && !(await q1(`SELECT 1 FROM posts WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.postId]))) throw notFound("Post");
  const code = randomToken(6).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8);
  const r = await q1<{ id: string; code: string }>(
    `INSERT INTO tracked_links(workspace_id, code, destination_url, label, product_id, post_id, platform) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, code`,
    [workspaceId, code, url, (i.label ?? "").slice(0, 120), i.productId ?? null, i.postId ?? null, i.platform ?? null],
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
  const l = await q1<{ id: string; destination_url: string }>(`SELECT id, destination_url FROM tracked_links WHERE code=$1`, [code]);
  if (!l) return null;
  let refHost: string | null;
  try { refHost = referrer ? new URL(referrer).hostname.slice(0, 120) : null; } catch { refHost = null; }
  await q(`INSERT INTO link_clicks(link_id, referrer_host, device) VALUES ($1,$2,$3)`, [l.id, refHost, deviceClass(ua)]);
  return l.destination_url;
}

export async function recordConversion(workspaceId: string, i: { occurredAt: Date; revenue?: number | null; currency?: string | null; linkCode?: string | null; productId?: string | null; externalRef?: string | null; source: "owner_entered" | "webhook" }, actor: string) {
  const link = i.linkCode ? await q1<{ id: string; product_id: string | null }>(`SELECT id, product_id FROM tracked_links WHERE workspace_id=$1 AND code=$2`, [workspaceId, i.linkCode]) : null;
  if (i.linkCode && !link) throw notFound("Tracked link");
  const r = await q1<{ id: string }>(
    `INSERT INTO conversions(workspace_id, link_id, product_id, occurred_at, revenue, currency, source, external_ref) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (workspace_id, external_ref) DO NOTHING RETURNING id`,
    [workspaceId, link?.id ?? null, i.productId ?? link?.product_id ?? null, i.occurredAt, i.revenue ?? null, i.currency ?? null, i.source, i.externalRef ?? null],
  );
  if (r) await audit({ workspaceId, actor, action: "conversion.record", entityType: "conversion", entityId: r.id, metadata: { source: i.source } });
  return { id: r?.id ?? null, duplicate: !r };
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
