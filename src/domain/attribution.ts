import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { EVENT_TYPES, type EventType } from "./conversions";

/**
 * Campaign intelligence (MVP 4 Phase H), computed only from stored records:
 * - verified: conversions whose converting touch is a Torch click id or link code reported with the conversion
 *   (or the owner's own entry), counted whole for that touch's campaign;
 * - estimated: fractional credit spread over a reported multi-touch journey by the chosen model;
 * - unavailable: a funnel stage or ratio with no data source (shown as null, never 0).
 */
export const MODELS = ["last_touch", "first_touch", "linear", "time_decay"] as const;
export type Model = (typeof MODELS)[number];
export const MODEL_LABEL: Record<Model, string> = { last_touch: "Last touch", first_touch: "First touch", linear: "Linear", time_decay: "Time decay (7-day half-life)" };
const HALF_LIFE_MS = 7 * 86400_000;
const PAYING: EventType[] = ["purchase", "subscription"];

/** Credit weights for one journey (oldest touch first). Sums to 1. */
export function weights(model: Model, touchTimes: Date[], convertedAt: Date): number[] {
  const n = touchTimes.length;
  if (!n) return [];
  if (n === 1) return [1];
  if (model === "last_touch") return touchTimes.map((_, k) => (k === n - 1 ? 1 : 0));
  if (model === "first_touch") return touchTimes.map((_, k) => (k === 0 ? 1 : 0));
  if (model === "linear") return touchTimes.map(() => 1 / n);
  const raw = touchTimes.map((t) => 2 ** (-(convertedAt.getTime() - t.getTime()) / HALF_LIFE_MS));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => w / sum);
}

type Group = { key: string; kind: "campaign" | "launch" | "other"; id: string | null; name: string };
type Money = Record<string, number>;
const add = (m: Money, cur: string | null, v: number) => { if (cur && v) m[cur] = (m[cur] ?? 0) + v; };
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export async function campaignIntelligence(workspaceId: string, opts: { days?: number; model?: Model } = {}) {
  const days = Math.min(365, Math.max(1, opts.days ?? 30));
  const model = opts.model ?? "last_touch";
  const groups = new Map<string, Group>();
  const campaigns = await q<{ id: string; name: string; ref: string; status: string }>(`SELECT id, name, ref, status FROM campaigns WHERE workspace_id=$1`, [workspaceId]);
  for (const c of campaigns) groups.set(`campaign:${c.id}`, { key: `campaign:${c.id}`, kind: "campaign", id: c.id, name: c.name });
  const launches = await q<{ id: string; name: string }>(`SELECT id, name FROM launches WHERE workspace_id=$1`, [workspaceId]);
  for (const l of launches) groups.set(`launch:${l.id}`, { key: `launch:${l.id}`, kind: "launch", id: l.id, name: `Launch: ${l.name}` });
  groups.set("other", { key: "other", kind: "other", id: null, name: "Links without a campaign" });

  const linkGroup = new Map((await q<{ id: string; g: string }>(
    `SELECT l.id, COALESCE('campaign:' || COALESCE(l.campaign_id, p.campaign_id)::text, 'launch:' || m.launch_id::text, 'other') g
       FROM tracked_links l LEFT JOIN posts p ON p.id=l.post_id LEFT JOIN launch_milestones m ON m.link_id=l.id WHERE l.workspace_id=$1`, [workspaceId])).map((r) => [r.id, r.g]));

  const conv = await q<{ id: string; occurred_at: Date; revenue: string | null; currency: string | null; event_type: EventType; link_id: string | null; campaign_id: string | null; attribution_basis: string; source: string }>(
    `SELECT id, occurred_at, revenue::text, currency, event_type, link_id, campaign_id, attribution_basis, source FROM conversions WHERE workspace_id=$1 AND occurred_at > now() - make_interval(days => $2)`, [workspaceId, days]);
  const touches = conv.length ? await q<{ conversion_id: string; link_id: string; touched_at: Date; verified: boolean }>(
    `SELECT conversion_id, link_id, touched_at, verified FROM conversion_touches WHERE conversion_id = ANY($1::uuid[]) ORDER BY conversion_id, position`, [conv.map((c) => c.id)]) : [];

  type Row = { verified: Record<string, number>; credited: Record<string, number>; revenueVerified: Money; revenueCredited: Money; multiTouch: number };
  const rows = new Map<string, Row>();
  const row = (k: string) => { let r = rows.get(k); if (!r) { r = { verified: {}, credited: {}, revenueVerified: {}, revenueCredited: {}, multiTouch: 0 }; rows.set(k, r); } return r; };
  const basis = { click_id: 0, link_code: 0, owner_entered: 0, campaign_reported: 0, none: 0 };
  let multiTouchConversions = 0;
  for (const c of conv) {
    const rev = c.revenue === null ? 0 : Number(c.revenue);
    const journey = touches.filter((t) => t.conversion_id === c.id);
    const path = journey.length ? journey : c.link_id ? [{ link_id: c.link_id, touched_at: c.occurred_at, verified: c.attribution_basis === "click_id" }] : [];
    if (!path.length) {
      if (c.campaign_id) { // campaign identifier reported without a link: verified at campaign level
        basis.campaign_reported++;
        const r = row(`campaign:${c.campaign_id}`);
        r.verified[c.event_type] = (r.verified[c.event_type] ?? 0) + 1; r.credited[c.event_type] = (r.credited[c.event_type] ?? 0) + 1;
        add(r.revenueVerified, c.currency, rev); add(r.revenueCredited, c.currency, rev);
      } else basis.none++;
      continue;
    }
    basis[c.attribution_basis as keyof typeof basis]++;
    if (path.length > 1) multiTouchConversions++;
    const last = path[path.length - 1]!;
    const lastGroup = c.campaign_id && c.attribution_basis !== "none" && !journey.length ? `campaign:${c.campaign_id}` : linkGroup.get(last.link_id) ?? "other";
    const v = row(lastGroup);
    v.verified[c.event_type] = (v.verified[c.event_type] ?? 0) + 1;
    add(v.revenueVerified, c.currency, rev);
    const w = weights(model, path.map((t) => t.touched_at), c.occurred_at);
    path.forEach((t, k) => {
      const r = row(linkGroup.get(t.link_id) ?? "other");
      r.credited[c.event_type] = (r.credited[c.event_type] ?? 0) + w[k]!;
      add(r.revenueCredited, c.currency, rev * w[k]!);
      if (path.length > 1) r.multiTouch++;
    });
  }

  // Funnel inputs: platform metrics for campaign posts, first-party clicks per group.
  const exposure = new Map((await q<{ campaign_id: string; posts: number; measured: number; exposure: string | null; engagements: string | null }>(
    `SELECT p.campaign_id, count(DISTINCT p.id)::int posts, count(m.post_id)::int measured, sum(COALESCE(m.impressions, m.views, m.members_reached))::text exposure,
            sum(COALESCE(m.reactions,0)+COALESCE(m.comments,0)+COALESCE(m.reshares,0)+COALESCE(m.saves,0))::text engagements
       FROM posts p JOIN publications pb ON pb.post_id=p.id AND NOT pb.is_mock
       LEFT JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true
      WHERE p.workspace_id=$1 AND p.campaign_id IS NOT NULL AND pb.accepted_at > now() - make_interval(days => $2) GROUP BY p.campaign_id`, [workspaceId, days])).map((r) => [`campaign:${r.campaign_id}`, r]));
  const clickRows = await q<{ link_id: string; n: number }>(
    `SELECT c.link_id, count(*)::int n FROM link_clicks c JOIN tracked_links l ON l.id=c.link_id WHERE l.workspace_id=$1 AND c.device <> 'bot' AND c.clicked_at > now() - make_interval(days => $2) GROUP BY c.link_id`, [workspaceId, days]);
  const clicks = new Map<string, number>();
  for (const r of clickRows) { const g = linkGroup.get(r.link_id) ?? "other"; clicks.set(g, (clicks.get(g) ?? 0) + r.n); }
  const costRows = await q<{ g: string; kind: string; currency: string; amount: string }>(
    `SELECT COALESCE('campaign:' || campaign_id::text, 'launch:' || launch_id::text) g, kind, currency, sum(amount)::text amount FROM campaign_costs
      WHERE workspace_id=$1 AND incurred_on > (now() - make_interval(days => $2))::date GROUP BY 1,2,3`, [workspaceId, days]);

  const keys = new Set([...rows.keys(), ...exposure.keys(), ...clicks.keys(), ...costRows.map((c) => c.g)]);
  const out = [...keys].map((key) => {
    const g = groups.get(key) ?? { key, kind: "other" as const, id: null, name: "Unknown" };
    const r = rows.get(key) ?? { verified: {}, credited: {}, revenueVerified: {}, revenueCredited: {}, multiTouch: 0 };
    const e = exposure.get(key);
    const cost: Money = {}; const adSpend: Money = {};
    for (const c of costRows.filter((x) => x.g === key)) { add(cost, c.currency, Number(c.amount)); if (c.kind === "ad_spend") add(adSpend, c.currency, Number(c.amount)); }
    const credited = Object.values(r.credited).reduce((a, b) => a + b, 0);
    const payingCredited = PAYING.reduce((n, t) => n + (r.credited[t] ?? 0), 0);
    const one = (m: Money) => { const k = Object.keys(m); return k.length === 1 ? { currency: k[0]!, amount: m[k[0]!]! } : null; };
    const c1 = one(cost), s1 = one(adSpend), rv = one(r.revenueCredited);
    const humanClicks = clicks.get(key) ?? null;
    return {
      key, kind: g.kind, id: g.id, name: g.name,
      funnel: {
        exposure: e && e.measured ? Number(e.exposure ?? 0) : null, engagements: e && e.measured ? Number(e.engagements ?? 0) : null, measuredPosts: e?.measured ?? 0, publishedPosts: e?.posts ?? 0,
        clicks: humanClicks,
        events: Object.fromEntries(EVENT_TYPES.map((t) => [t, { verified: r.verified[t] ?? 0, credited: round(r.credited[t] ?? 0) }])) as Record<EventType, { verified: number; credited: number }>,
      },
      conversions: { verified: Object.values(r.verified).reduce((a, b) => a + b, 0), credited: round(credited), estimated: model !== "last_touch" || r.multiTouch > 0 },
      revenue: { verified: r.revenueVerified, credited: Object.fromEntries(Object.entries(r.revenueCredited).map(([k, v]) => [k, round(v)])) },
      cost, adSpend,
      costPerConversion: c1 && credited > 0 ? { currency: c1.currency, amount: round(c1.amount / credited) } : null,
      costPerPayingCustomer: c1 && payingCredited > 0 ? { currency: c1.currency, amount: round(c1.amount / payingCredited) } : null,
      roas: s1 && rv && s1.currency === rv.currency && s1.amount > 0 ? round(rv.amount / s1.amount) : null,
      clickToConversion: humanClicks ? round(credited / humanClicks, 4) : null,
    };
  }).sort((a, b) => b.conversions.credited - a.conversions.credited || (b.funnel.clicks ?? 0) - (a.funnel.clicks ?? 0));

  return {
    days, model, groups: out,
    totals: { conversions: conv.length, multiTouchConversions, basis, unattributed: basis.none },
    definitions: {
      verified: "Converting touch reported with the conversion: a Torch click id (click level), a link code or campaign identifier sent by your site, or your own entry.",
      estimated: "Fractional credit from the selected model across the touches reported for each conversion.",
      unavailable: "Shown as —: no platform metrics, no tracked clicks or no costs were recorded for that campaign.",
    },
  };
}

// ---- costs ----------------------------------------------------------------------------------------
export const CostInput = z.object({
  campaignId: z.string().uuid().nullable().default(null), launchId: z.string().uuid().nullable().default(null),
  kind: z.enum(["ad_spend", "production", "tools", "other"]), amount: z.number().min(0).max(1e10), currency: z.string().regex(/^[A-Z]{3}$/),
  incurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().trim().max(200).optional(),
}).strict();

export async function addCost(workspaceId: string, actor: string, raw: unknown) {
  const i = CostInput.parse(raw);
  if (Boolean(i.campaignId) === Boolean(i.launchId)) throw new AppError("COST_TARGET", "Choose one campaign or one launch", 422);
  if (i.campaignId && !(await q1(`SELECT 1 FROM campaigns WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.campaignId]))) throw notFound("Campaign");
  if (i.launchId && !(await q1(`SELECT 1 FROM launches WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.launchId]))) throw notFound("Launch");
  const r = await q1<{ id: string }>(`INSERT INTO campaign_costs(workspace_id, campaign_id, launch_id, kind, amount, currency, incurred_on, note, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [workspaceId, i.campaignId, i.launchId, i.kind, i.amount, i.currency, i.incurredOn, i.note ?? null, actor]);
  await audit({ workspaceId, actor, action: "cost.record", entityType: "campaign_cost", entityId: r!.id, metadata: { kind: i.kind, amount: i.amount, currency: i.currency } });
  return { id: r!.id };
}
export const listCosts = (workspaceId: string) =>
  q<{ id: string; target: string; kind: string; amount: string; currency: string; incurred_on: string; note: string | null }>(
    `SELECT k.id, COALESCE(c.name, 'Launch: ' || l.name) target, k.kind, k.amount::text, k.currency, to_char(k.incurred_on, 'YYYY-MM-DD') incurred_on, k.note
       FROM campaign_costs k LEFT JOIN campaigns c ON c.id=k.campaign_id LEFT JOIN launches l ON l.id=k.launch_id WHERE k.workspace_id=$1 ORDER BY k.incurred_on DESC LIMIT 50`, [workspaceId]);
export async function deleteCost(workspaceId: string, actor: string, id: string) {
  if (!(await q1(`DELETE FROM campaign_costs WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]))) throw notFound("Cost");
  await audit({ workspaceId, actor, action: "cost.delete", entityType: "campaign_cost", entityId: id });
}
