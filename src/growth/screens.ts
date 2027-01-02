import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { primaryCurrency } from "@/domain/metrics";
import { createDeal, getContact, moveDeal, tagsAdded } from "@/domain/customers";
import type { Measure } from "./measures";
import { marksOf, type Mark } from "@/components/brand-paths";

export type PillState = "running" | "draft" | "paused" | "done" | "ended";
type Ws = { id: string; timezone: string };
/** What the growth screens show. Everything is counted from records; practice ads and simulated posts never enter a total. */
export type Day = { day: string; reach: number; leads: number; sales: number; clicks: number; conversions: number; revenue: number; spend: number; paid: number };
export type Totals = Omit<Day, "day"> & { roas: number | null; rate: number | null };
export type Row = { id: string; kind: "ad" | "post"; name: string; about: string; href: string; platforms: Mark[]; practice: boolean; state: PillState; raw: string; currency: string; asset: string | null; reach: number | null; clicks: number | null; leads: number | null; sales: number; conversions: number; revenue: number; spend: number; roas: number | null; last: Date; goal: { measure: Measure; target: number; done: number } | null };

const LEAD = `('lead','registration','trial')`, SALE = `('purchase','subscription')`;
// An order that was refunded or cancelled is taken out again.
const KEPT = `NOT EXISTS (SELECT 1 FROM commerce_orders o WHERE o.workspace_id=v.workspace_id AND v.external_ref='order:'||o.external_ref AND o.status<>'paid')`;
export const sumDays = (d: Day[]): Totals => { const t = d.reduce((a, x) => ({ reach: a.reach + x.reach, leads: a.leads + x.leads, sales: a.sales + x.sales, clicks: a.clicks + x.clicks, conversions: a.conversions + x.conversions, revenue: a.revenue + x.revenue, spend: a.spend + x.spend, paid: a.paid + x.paid }), { reach: 0, leads: 0, sales: 0, clicks: 0, conversions: 0, revenue: 0, spend: 0, paid: 0 }); return { ...t, roas: t.spend > 0 ? t.paid / t.spend : null, rate: t.clicks > 0 && t.conversions <= t.clicks ? t.conversions / t.clicks : null }; };
/** The total of the last `n` days on each day, so that the line ends at the number in the tile. */
export const rolling = (d: number[], n: number) => d.slice(n).map((_, i) => d.slice(i + 1, i + 1 + n).reduce((a, b) => a + b, 0));

/** Each of the last `days` x 2 days: the period and the one before it. */
export async function dailyNumbers(ws: Ws, days: number, currency: string): Promise<Day[]> {
  return q<Day>(`WITH d AS (SELECT generate_series((now() AT TIME ZONE $2)::date - ($3::int * 2 - 1), (now() AT TIME ZONE $2)::date, interval '1 day')::date AS day),
      r AS (SELECT (pb.accepted_at AT TIME ZONE $2)::date AS day, sum(COALESCE(m.members_reached, m.impressions, m.views, 0)) n FROM publications pb JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=pb.post_id ORDER BY captured_at DESC LIMIT 1) m ON true WHERE pb.workspace_id=$1 AND NOT pb.is_mock GROUP BY 1),
      a AS (SELECT x.day, sum(COALESCE(x.reach, x.impressions, 0)) reach, sum(x.clicks) clicks, sum(x.spend) FILTER (WHERE c.currency=$4) spend FROM ad_days x JOIN ad_campaigns c ON c.id=x.campaign_id WHERE x.workspace_id=$1 AND c.channel<>'practice' GROUP BY 1),
      k AS (SELECT (c.clicked_at AT TIME ZONE $2)::date AS day, count(*) n FROM link_clicks c JOIN tracked_links l ON l.id=c.link_id WHERE l.workspace_id=$1 AND c.device<>'bot' AND NOT EXISTS (SELECT 1 FROM ad_campaigns a WHERE a.link_id=l.id) GROUP BY 1),
      p AS (SELECT (created_at AT TIME ZONE $2)::date AS day, count(*) n FROM contacts WHERE workspace_id=$1 AND source<>'import' GROUP BY 1),
      v AS (SELECT (v.occurred_at AT TIME ZONE $2)::date AS day, count(*) all_n, count(*) FILTER (WHERE v.event_type IN ${SALE}) n, sum(v.revenue) FILTER (WHERE v.currency=$4) revenue, sum(v.revenue) FILTER (WHERE v.currency=$4 AND (EXISTS (SELECT 1 FROM ad_campaigns a WHERE a.link_id=v.link_id AND a.channel<>'practice') OR EXISTS (SELECT 1 FROM campaign_costs cc LEFT JOIN tracked_links l ON l.id=v.link_id LEFT JOIN posts po ON po.id=l.post_id WHERE cc.kind='ad_spend' AND cc.campaign_id=COALESCE(v.campaign_id, l.campaign_id, po.campaign_id)))) paid FROM conversions v WHERE v.workspace_id=$1 AND ${KEPT} GROUP BY 1),
      s AS (SELECT day, sum(n) n, sum(r) r FROM (SELECT incurred_on AS day, amount n, 0 r FROM campaign_costs WHERE workspace_id=$1 AND kind='ad_spend' AND currency=$4 UNION ALL SELECT r.period_end, r.spend, COALESCE(r.revenue,0) FROM ad_results r JOIN ad_budget_plans b ON b.id=r.plan_id WHERE r.workspace_id=$1 AND b.currency=$4) x GROUP BY 1)
    SELECT d.day::text AS day, (COALESCE(r.n,0)+COALESCE(a.reach,0))::float8 reach, COALESCE(p.n,0)::int leads, COALESCE(v.n,0)::int sales, (COALESCE(k.n,0)+COALESCE(a.clicks,0))::int clicks, COALESCE(v.all_n,0)::int conversions, COALESCE(v.revenue,0)::float8 revenue, (COALESCE(a.spend,0)+COALESCE(s.n,0))::float8 spend, (COALESCE(v.paid,0)+COALESCE(s.r,0))::float8 paid
      FROM d LEFT JOIN r USING (day) LEFT JOIN a USING (day) LEFT JOIN k USING (day) LEFT JOIN p USING (day) LEFT JOIN v USING (day) LEFT JOIN s USING (day) ORDER BY d.day`, [ws.id, ws.timezone, days, currency]);
}

export type Channel = { key: string; name: string; revenue: number; spend: number; clicks: number; conversions: number };
const CHANNEL: [RegExp, string, string][] = [[/facebook|instagram|^meta/i, "meta", "Facebook & Instagram"], [/youtube/i, "youtube", "YouTube"], [/tiktok/i, "tiktok", "TikTok"], [/linkedin/i, "linkedin", "LinkedIn"], [/google/i, "google", "Google"], [/whatsapp/i, "whatsapp", "WhatsApp"], [/^x$|twitter/i, "x", "X (Twitter)"]];
export const channelOf = (platform: string | null): { key: string; name: string } => { const c = CHANNEL.find(([r]) => platform && r.test(platform)); return c ? { key: c[1], name: c[2] } : { key: "other", name: "No channel known" }; };
/** Where the money, the clicks and the results came from. A sale without a link of Torch stands under "No channel known". */
export async function channels(ws: Ws, days: number, currency: string): Promise<Channel[]> {
  const rows = await q<{ platform: string | null; revenue: number; spend: number; clicks: number; conversions: number }>(`WITH since AS (SELECT (((now() AT TIME ZONE $2)::date - ($3::int - 1))::timestamp AT TIME ZONE $2) at, (now() AT TIME ZONE $2)::date - ($3::int - 1) AS day),
      link AS (SELECT l.id, a.id ad, COALESCE(CASE WHEN a.channel<>'practice' THEN a.platform END, sc.provider, cs.provider, l.platform) platform, a.channel='practice' practice FROM tracked_links l LEFT JOIN ad_campaigns a ON a.link_id=l.id LEFT JOIN posts p ON p.id=l.post_id LEFT JOIN social_connections sc ON sc.id=p.connection_id LEFT JOIN campaigns c ON c.id=l.campaign_id LEFT JOIN social_connections cs ON cs.id=c.connection_id WHERE l.workspace_id=$1),
      all_rows AS (
        SELECT COALESCE(l.platform, cs.provider) platform, CASE WHEN v.currency=$4 THEN COALESCE(v.revenue,0) ELSE 0 END revenue, 0 spend, 0 clicks, 1 conversions FROM conversions v LEFT JOIN link l ON l.id=v.link_id LEFT JOIN campaigns c ON c.id=v.campaign_id LEFT JOIN social_connections cs ON cs.id=c.connection_id, since WHERE v.workspace_id=$1 AND v.occurred_at>=since.at AND ${KEPT}
        UNION ALL SELECT c.platform, 0, CASE WHEN c.currency=$4 THEN COALESCE(d.spend,0) ELSE 0 END, COALESCE(d.clicks,0), 0 FROM ad_days d JOIN ad_campaigns c ON c.id=d.campaign_id, since WHERE d.workspace_id=$1 AND c.channel<>'practice' AND d.day>=since.day
        UNION ALL SELECT l.platform, 0, 0, 1, 0 FROM link_clicks k JOIN link l ON l.id=k.link_id, since WHERE k.device<>'bot' AND l.ad IS NULL AND k.clicked_at>=since.at
        UNION ALL SELECT sc.provider, 0, k.amount, 0, 0 FROM campaign_costs k LEFT JOIN campaigns c ON c.id=k.campaign_id LEFT JOIN social_connections sc ON sc.id=c.connection_id, since WHERE k.workspace_id=$1 AND k.kind='ad_spend' AND k.currency=$4 AND k.incurred_on>=since.day
        UNION ALL SELECT b.platform, COALESCE(r.revenue,0), r.spend, 0, 0 FROM ad_results r JOIN ad_budget_plans b ON b.id=r.plan_id, since WHERE r.workspace_id=$1 AND b.currency=$4 AND r.period_end>=since.day)
    SELECT platform, sum(revenue)::float8 revenue, sum(spend)::float8 spend, sum(clicks)::int clicks, sum(conversions)::int conversions FROM all_rows GROUP BY 1`, [ws.id, ws.timezone, days, currency]);
  const m = new Map<string, Channel>(); for (const r of rows) { const c = channelOf(r.platform), x = m.get(c.key) ?? { ...c, revenue: 0, spend: 0, clicks: 0, conversions: 0 }; x.revenue += r.revenue; x.spend += r.spend; x.clicks += r.clicks; x.conversions += r.conversions; m.set(c.key, x); }
  return [...m.values()].sort((a, b) => Number(a.key === "other") - Number(b.key === "other") || b.revenue - a.revenue || b.clicks - a.clicks);
}

const AD_STATE: Record<string, PillState> = { running: "running", launching: "running", paused: "paused", ended: "ended", draft: "draft", ready: "draft", failed: "draft" }, POST_STATE: Record<string, PillState> = { ACTIVE: "running", PAUSED: "paused", NEEDS_REAUTHORIZATION: "paused", DRAFT: "draft", STOPPED: "ended" };
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
/** Ads and posting campaigns in one list, newest work first. `days` = null counts from the beginning. */
export async function campaignRows(ws: Ws, days: number | null, limit = 200): Promise<Row[]> {
  const since = days === null ? "1970-01-01" : new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const currency = await currencyOf(ws.id), [ads, posts] = await Promise.all([
    q<Record<string, unknown> & { id: string; last: Date }>(`SELECT c.id, c.name, c.channel, c.platform, c.state, c.goal, c.updated_at last, i.headline, COALESCE(i.asset_id, pr.cover_asset_id) asset, d.reach, d.clicks, d.spend, d.results, v.leads, v.sales, v.revenue, v.n conversions, c.currency, c.link_id IS NOT NULL linked, g.measure, g.target, dx.reach g_reach, dx.clicks g_clicks, dx.results g_results, vx.leads g_leads, vx.sales g_sales
        FROM ad_campaigns c LEFT JOIN products pr ON pr.id=c.product_id LEFT JOIN growth_goals g ON g.ad_id=c.id
        LEFT JOIN LATERAL (SELECT headline, asset_id FROM ad_items WHERE campaign_id=c.id ORDER BY (asset_id IS NULL), label LIMIT 1) i ON true
        LEFT JOIN LATERAL (SELECT sum(COALESCE(reach, impressions)) reach, sum(clicks) clicks, sum(spend) spend, sum(results) results FROM ad_days WHERE campaign_id=c.id AND day>=$2::date) d ON true
        LEFT JOIN LATERAL (SELECT sum(COALESCE(reach, impressions)) reach, sum(clicks) clicks, sum(results) results FROM ad_days WHERE campaign_id=c.id) dx ON true
        LEFT JOIN LATERAL (SELECT count(*) n, count(*) FILTER (WHERE v.event_type IN ${LEAD}) leads, count(*) FILTER (WHERE v.event_type IN ${SALE}) sales, sum(v.revenue) FILTER (WHERE v.currency=c.currency) revenue FROM conversions v WHERE v.workspace_id=c.workspace_id AND v.link_id=c.link_id AND v.occurred_at>=$2::date AND ${KEPT}) v ON true
        LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE v.event_type IN ${LEAD}) leads, count(*) FILTER (WHERE v.event_type IN ${SALE}) sales FROM conversions v WHERE v.workspace_id=c.workspace_id AND v.link_id=c.link_id AND ${KEPT}) vx ON true
       WHERE c.workspace_id=$1 ORDER BY c.updated_at DESC LIMIT $3`, [ws.id, since, limit]),
    q<Record<string, unknown> & { id: string; last: Date }>(`WITH link AS (SELECT l.id, COALESCE(l.campaign_id, p.campaign_id) cid FROM tracked_links l LEFT JOIN posts p ON p.id=l.post_id WHERE l.workspace_id=$1)
       SELECT c.id, c.name, c.goal, c.status, sc.provider, GREATEST(c.updated_at, o.last) last, COALESCE(o.asset, pr.cover_asset_id) asset, o.reach, o.g_reach, o.g_posts, k.n clicks, k.all_n g_clicks, v.leads, v.sales, v.revenue, v.n conversions, v.g_leads, v.g_sales, s.spend, s.paid, g.measure, g.target
         FROM campaigns c JOIN social_connections sc ON sc.id=c.connection_id LEFT JOIN products pr ON pr.id=c.product_ids[1] LEFT JOIN growth_goals g ON g.campaign_id=c.id
         LEFT JOIN LATERAL (SELECT max(pb.accepted_at) last, sum(COALESCE(m.members_reached, m.impressions, m.views)) FILTER (WHERE NOT pb.is_mock AND pb.accepted_at>=$2::date) reach, sum(COALESCE(m.members_reached, m.impressions, m.views)) FILTER (WHERE NOT pb.is_mock) g_reach, count(pb.post_id) FILTER (WHERE NOT pb.is_mock) g_posts, (array_agg(r.media_asset_id ORDER BY p.created_at DESC) FILTER (WHERE r.media_asset_id IS NOT NULL AND a.kind IN ('image','rendered_image')))[1] asset FROM posts p LEFT JOIN publications pb ON pb.post_id=p.id LEFT JOIN post_revisions r ON r.id=p.latest_revision_id LEFT JOIN assets a ON a.id=r.media_asset_id LEFT JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true WHERE p.campaign_id=c.id) o ON true
         LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE x.clicked_at>=$2::date) n, count(*) all_n FROM link_clicks x JOIN link l ON l.id=x.link_id WHERE l.cid=c.id AND x.device<>'bot') k ON true
         LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE v.occurred_at>=$2::date) n, count(*) FILTER (WHERE v.event_type IN ${LEAD} AND v.occurred_at>=$2::date) leads, count(*) FILTER (WHERE v.event_type IN ${SALE} AND v.occurred_at>=$2::date) sales, sum(v.revenue) FILTER (WHERE v.occurred_at>=$2::date AND v.currency=$4) revenue, count(*) FILTER (WHERE v.event_type IN ${LEAD}) g_leads, count(*) FILTER (WHERE v.event_type IN ${SALE}) g_sales FROM conversions v WHERE v.workspace_id=$1 AND (v.campaign_id=c.id OR v.link_id IN (SELECT id FROM link WHERE cid=c.id)) AND ${KEPT}) v ON true
         LEFT JOIN LATERAL (SELECT sum(amount) FILTER (WHERE incurred_on>=$2::date) spend, count(*) paid FROM campaign_costs WHERE campaign_id=c.id AND kind='ad_spend' AND currency=$4) s ON true
        WHERE c.workspace_id=$1 ORDER BY c.updated_at DESC LIMIT $3`, [ws.id, since, limit, currency]),
  ]);
  const goal = (x: Record<string, unknown>): Row["goal"] => x.measure ? { measure: x.measure as Measure, target: Number(x.target), done: Number(x[`g_${x.measure as string}`] ?? 0) } : null;
  const made: Row[] = [
    // A chat that an ad started is a lead: somebody wrote to the business.
    ...ads.map((x): Row => { const chats = x.goal === "messages" ? num(x.results) : null, leads = x.linked || chats !== null ? Number(x.leads ?? 0) + (chats ?? 0) : null, spend = Number(x.spend ?? 0), revenue = Number(x.revenue ?? 0), practice = x.channel === "practice"; return { id: x.id, kind: "ad", name: String(x.name), about: String(x.headline || "Paid ads"), href: `/promote/${x.id}`, platforms: marksOf(String(x.platform)), practice, state: AD_STATE[String(x.state)] ?? "draft", raw: String(x.state), currency: String(x.currency), asset: x.asset as string | null, reach: num(x.reach), clicks: num(x.clicks), leads, sales: Number(x.sales ?? 0), conversions: Number(x.conversions ?? 0), revenue, spend, roas: !practice && spend > 0 && x.linked ? revenue / spend : null, last: x.last, goal: goal({ ...x, g_leads: Number(x.g_leads ?? 0) + (x.goal === "messages" ? Number(x.g_results ?? 0) : 0) }) }; }),
    ...posts.map((x): Row => { const spend = Number(x.spend ?? 0), revenue = Number(x.revenue ?? 0); return { id: x.id, kind: "post", name: String(x.name), about: String(x.goal || "Posts that go out by themselves"), href: `/campaigns/${x.id}`, platforms: marksOf(String(x.provider)), practice: x.provider === "mock", state: POST_STATE[String(x.status)] ?? "draft", raw: String(x.status), currency, asset: x.asset as string | null, reach: num(x.reach), clicks: num(x.clicks), leads: Number(x.leads ?? 0), sales: Number(x.sales ?? 0), conversions: Number(x.conversions ?? 0), revenue, spend, roas: spend > 0 ? revenue / spend : null, last: x.last, goal: goal(x) }; }),
  ];
  return made.sort((a, b) => b.last.getTime() - a.last.getTime()).slice(0, limit);
}
export async function currencyOf(ws: string) { return (await primaryCurrency(ws)) ?? (await q1<{ c: string }>(`SELECT currency c FROM ad_campaigns WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 1`, [ws]))?.c ?? "NGN"; }

const Id = z.string().uuid();
export const GrowthInput = z.discriminatedUnion("op", [
  z.object({ op: z.literal("goal"), kind: z.enum(["ad", "post"]), id: Id, measure: z.enum(["reach", "clicks", "leads", "sales", "posts"]), target: z.number().int().min(1).max(1e8).nullable() }).strict(),
  z.object({ op: z.literal("qualify"), contactId: Id }).strict(),
  z.object({ op: z.literal("tag"), ids: z.array(Id).min(1).max(200), tag: z.string().trim().min(1, "Write the tag").max(30) }).strict(),
  z.object({ op: z.literal("phrase.add"), phrase: z.string().trim().toLowerCase().min(2, "Write the word or phrase").max(120) }).strict(),
  z.object({ op: z.literal("phrase.remove"), phrase: z.string().trim().toLowerCase().min(1).max(120) }).strict(),
  z.object({ op: z.literal("month.save"), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), currency: z.string().regex(/^[A-Z]{3}$/), total: z.number().positive("Write the amount for the month").max(1e11), shares: z.array(z.object({ key: z.string().min(1).max(30), percent: z.number().min(0).max(100) }).strict()).min(1).max(12).refine((s) => Math.abs(s.reduce((n, x) => n + x.percent, 0) - 100) < 0.5, "The parts must add up to 100%").refine((s) => new Set(s.map((x) => x.key)).size === s.length, "Each channel stands once") }).strict(),
]);
export async function growthOp(ws: Ws, actor: string, raw: z.infer<typeof GrowthInput>) {
  const b = raw, done = { ok: true };
  if (b.op === "goal") {
    const col = b.kind === "ad" ? "ad_id" : "campaign_id"; if (b.kind === "ad" && b.measure === "posts") throw notFound("Goal");
    if (!(await q1(`SELECT 1 FROM ${b.kind === "ad" ? "ad_campaigns" : "campaigns"} WHERE workspace_id=$1 AND id=$2`, [ws.id, b.id]))) throw notFound("Campaign");
    if (b.target === null) await q(`DELETE FROM growth_goals WHERE workspace_id=$1 AND ${col}=$2`, [ws.id, b.id]);
    else await q(`INSERT INTO growth_goals(workspace_id, ${col}, measure, target) VALUES ($1,$2,$3,$4) ON CONFLICT (${col}) DO UPDATE SET measure=EXCLUDED.measure, target=EXCLUDED.target`, [ws.id, b.id, b.measure, b.target]); return done;
  }
  if (b.op === "qualify") { // One tap in place of opening a deal and moving it.
    const c = await getContact(ws.id, b.contactId), d = await q1<{ id: string; stage: string }>(`SELECT id, stage FROM deals WHERE workspace_id=$1 AND contact_id=$2 AND stage NOT IN ('won','lost') ORDER BY created_at DESC LIMIT 1`, [ws.id, c.id]);
    if (d && d.stage !== "new") return done; const id = d?.id ?? (await createDeal(ws.id, actor, { contactId: c.id, title: `Sale to ${c.name ?? c.email ?? c.phone ?? "a customer"}`.slice(0, 160) })).id; await moveDeal(ws.id, actor, id, "qualified"); return done;
  }
  if (b.op === "tag") { await tx(async (c) => { for (const r of await q<{ id: string }>(`UPDATE contacts SET tags=tags || $3::text, updated_at=now() WHERE workspace_id=$1 AND id=ANY($2) AND NOT ($3 = ANY(tags)) RETURNING id`, [ws.id, b.ids, b.tag], c)) await tagsAdded(ws.id, r.id, [b.tag], c); }); return done; }
  if (b.op === "phrase.add") { await q(`INSERT INTO seo_keywords(workspace_id, keyword, tracked) SELECT $1, $2, true WHERE (SELECT count(*) FROM seo_keywords WHERE workspace_id=$1 AND tracked) < 300 ON CONFLICT (workspace_id, keyword) DO UPDATE SET tracked=true`, [ws.id, b.phrase]); return done; }
  if (b.op === "phrase.remove") { await q(`UPDATE seo_keywords SET tracked=false WHERE workspace_id=$1 AND keyword=$2`, [ws.id, b.phrase]); return done; }
  await q(`INSERT INTO ad_months(workspace_id, month, currency, total, shares) VALUES ($1,$2::date,$3,$4,$5) ON CONFLICT (workspace_id, month) DO UPDATE SET currency=EXCLUDED.currency, total=EXCLUDED.total, shares=EXCLUDED.shares, updated_at=now()`, [ws.id, `${b.month}-01`, b.currency, b.total, JSON.stringify(b.shares)]); return done;
}
