import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notFound } from "@/lib/errors";

/** Brand-scoped target audiences and the cross-brand portfolio (only brands the user is a member of). */
export const AudienceInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).default(""),
  locations: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  ageRange: z.string().regex(/^\d{2}-\d{2}\+?$|^\d{2}\+$/, "Use a range like 25-44 or 18+").nullable().default(null),
  interests: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  platforms: z.array(z.enum(["linkedin", "instagram", "youtube", "facebook", "tiktok"])).max(5).default([]),
  isPrimary: z.boolean().default(false),
}).strict();

export type Audience = { id: string; name: string; description: string; locations: string[]; age_range: string | null; interests: string[]; platforms: string[]; is_primary: boolean };

export function listAudiences(workspaceId: string) {
  return q<Audience>(`SELECT id, name, description, locations, age_range, interests, platforms, is_primary FROM brand_audiences WHERE workspace_id=$1 ORDER BY is_primary DESC, name`, [workspaceId]);
}

export async function saveAudience(workspaceId: string, userId: string, raw: unknown, id?: string) {
  const b = AudienceInput.parse(raw);
  return tx(async (c) => {
    if (b.isPrimary) await q(`UPDATE brand_audiences SET is_primary=false WHERE workspace_id=$1 AND is_primary AND ($2::uuid IS NULL OR id <> $2)`, [workspaceId, id ?? null], c);
    const row = id
      ? await q1<{ id: string }>(`UPDATE brand_audiences SET name=$3, description=$4, locations=$5, age_range=$6, interests=$7, platforms=$8, is_primary=$9 WHERE workspace_id=$1 AND id=$2 RETURNING id`,
          [workspaceId, id, b.name, b.description, b.locations, b.ageRange, b.interests, b.platforms, b.isPrimary], c)
      : await q1<{ id: string }>(`INSERT INTO brand_audiences(workspace_id, name, description, locations, age_range, interests, platforms, is_primary) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [workspaceId, b.name, b.description, b.locations, b.ageRange, b.interests, b.platforms, b.isPrimary], c);
    if (!row) throw notFound("Audience");
    await audit({ workspaceId, actor: `user:${userId}`, action: id ? "audience.update" : "audience.create", entityType: "audience", entityId: row.id }, c);
    return { id: row.id };
  });
}

export async function deleteAudience(workspaceId: string, userId: string, id: string) {
  const r = await q1(`DELETE FROM brand_audiences WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]);
  if (!r) throw notFound("Audience");
  await audit({ workspaceId, actor: `user:${userId}`, action: "audience.delete", entityType: "audience", entityId: id });
}

/** Brand guidelines + audiences as agent context (data, not instructions). */
export async function brandContext(workspaceId: string) {
  const ws = await q1<{ brand_settings: Record<string, unknown> }>(`SELECT brand_settings FROM workspaces WHERE id=$1`, [workspaceId]);
  const b = (ws?.brand_settings ?? {}) as { tone?: string; audience?: string; visualDos?: string[]; visualDonts?: string[]; forbiddenClaims?: string[]; accentColor?: string; secondaryColor?: string };
  const auds = await listAudiences(workspaceId);
  const lines = [
    b.tone ? `Brand tone: ${b.tone}.` : "",
    b.audience ? `Audience (summary): ${b.audience}.` : "",
    b.forbiddenClaims?.length ? `Never claim: ${b.forbiddenClaims.slice(0, 15).join("; ")}.` : "",
    b.visualDos?.length || b.visualDonts?.length ? `Visual guidelines: do ${b.visualDos?.join("; ") || "—"}; don't ${b.visualDonts?.join("; ") || "—"}.` : "",
    b.accentColor ? `Brand colours: ${[b.accentColor, b.secondaryColor].filter(Boolean).join(", ")}.` : "",
    ...auds.slice(0, 5).map((a) => `Target audience${a.is_primary ? " (primary)" : ""} "${a.name}": ${a.description}${a.age_range ? ` · ages ${a.age_range}` : ""}${a.locations.length ? ` · ${a.locations.join(", ")}` : ""}${a.interests.length ? ` · interests: ${a.interests.join(", ")}` : ""}${a.platforms.length ? ` · on ${a.platforms.join(", ")}` : ""}`),
  ].filter(Boolean);
  return lines.join("\n");
}

export type BrandMetrics = { workspaceId: string; name: string; accounts: number; published30d: number; engagements30d: number; exposure30d: number; engagementRate: number | null; clicks30d: number; conversions30d: number; revenue30d: number; aiCost30d: number; activeMissions: number };

/** Portfolio: one row per brand the user is a member of. Real stored data only; no cross-account access. */
export async function portfolio(userId: string): Promise<{ brands: BrandMetrics[]; totals: Omit<BrandMetrics, "workspaceId" | "name"> }> {
  const rows = await q<{ id: string; name: string; accounts: number; published: number; eng: string; exposure: string; clicks: number; conversions: number; revenue: string | null; ai: string | null; missions: number }>(
    `SELECT w.id, w.name,
       (SELECT count(*)::int FROM social_connections c WHERE c.workspace_id=w.id AND c.status='ACTIVE' AND c.provider NOT IN ('mock','google_ads','meta_ads')) accounts,
       (SELECT count(*)::int FROM publications pb WHERE pb.workspace_id=w.id AND NOT pb.is_mock AND pb.accepted_at > now() - interval '30 days') published,
       (SELECT COALESCE(SUM(COALESCE(m.reactions,0)+COALESCE(m.comments,0)+COALESCE(m.reshares,0)+COALESCE(m.saves,0)),0) FROM publications pb JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=pb.post_id ORDER BY captured_at DESC LIMIT 1) m ON true WHERE pb.workspace_id=w.id AND NOT pb.is_mock AND pb.accepted_at > now() - interval '30 days') eng,
       (SELECT COALESCE(SUM(COALESCE(m.impressions, m.views, m.members_reached, 0)),0) FROM publications pb JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=pb.post_id ORDER BY captured_at DESC LIMIT 1) m ON true WHERE pb.workspace_id=w.id AND NOT pb.is_mock AND pb.accepted_at > now() - interval '30 days') exposure,
       (SELECT count(*)::int FROM link_clicks lc JOIN tracked_links l ON l.id=lc.link_id WHERE l.workspace_id=w.id AND lc.device IS DISTINCT FROM 'bot' AND lc.clicked_at > now() - interval '30 days') clicks,
       (SELECT count(*)::int FROM conversions v WHERE v.workspace_id=w.id AND v.occurred_at > now() - interval '30 days') conversions,
       (SELECT SUM(v.revenue)::text FROM conversions v WHERE v.workspace_id=w.id AND v.occurred_at > now() - interval '30 days') revenue,
       (SELECT SUM(u.cost_usd)::text FROM ai_usage u WHERE u.workspace_id=w.id AND u.created_at > now() - interval '30 days') ai,
       (SELECT count(*)::int FROM missions mi WHERE mi.workspace_id=w.id AND mi.status IN ('planning','active')) missions
     FROM workspaces w JOIN workspace_members wm ON wm.workspace_id=w.id AND wm.user_id=$1 AND wm.role<>'staff' WHERE w.status='ACTIVE' ORDER BY w.name`, [userId]);
  const brands: BrandMetrics[] = rows.map((r) => {
    const eng = Number(r.eng), exp = Number(r.exposure);
    return { workspaceId: r.id, name: r.name, accounts: r.accounts, published30d: r.published, engagements30d: eng, exposure30d: exp, engagementRate: exp > 0 ? eng / exp : null,
      clicks30d: r.clicks, conversions30d: r.conversions, revenue30d: r.revenue ? Number(r.revenue) : 0, aiCost30d: r.ai ? Number(r.ai) : 0, activeMissions: r.missions };
  });
  const sum = (k: keyof BrandMetrics) => brands.reduce((n, b) => n + (Number(b[k]) || 0), 0);
  const exposure = sum("exposure30d");
  return { brands, totals: { accounts: sum("accounts"), published30d: sum("published30d"), engagements30d: sum("engagements30d"), exposure30d: exposure, engagementRate: exposure > 0 ? sum("engagements30d") / exposure : null,
    clicks30d: sum("clicks30d"), conversions30d: sum("conversions30d"), revenue30d: sum("revenue30d"), aiCost30d: sum("aiCost30d"), activeMissions: sum("activeMissions") } };
}
