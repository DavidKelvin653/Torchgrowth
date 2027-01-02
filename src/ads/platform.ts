import fs from "node:fs";
import { facebookGraphBase, facebookVersion, redactMeta, withAppSecretProof } from "@/providers/oauth";
import { major, minor, type Audience, type Campaign, type Goal, type Item } from "./rules";

/**
 * What an advertising platform must be able to do. Built from Meta's Marketing API pages (read on 2 Jan 2027) and tested against a simulated server only.
 * A campaign is always made paused; only `power(campaign, "ACTIVE")` lets money flow.
 */
export type Account = { currency: string; active: boolean; funded: boolean; minDaily: number | null; name: string };
export type Kind = "campaign" | "image" | "creative" | "adset" | "ad";
export type Row = { ad: string; adset: string; day: string; spend: number; impressions: number; reach: number; clicks: number; results: number };
export type Status = { campaign: string; ads: Map<string, { status: string; why: string | null }> };
export interface Platform {
  account(): Promise<Account>;
  /** Looks for something that an earlier, cut-off request may have made. */
  find(kind: Kind, name: string, campaign: string | null): Promise<string | null>;
  campaign(c: Campaign, name: string): Promise<string>;
  image(file: string, name: string): Promise<string>;
  creative(c: Campaign, i: Item, name: string, page: string, image: string | null, link: string | null): Promise<string>;
  adset(c: Campaign, a: Audience, name: string, campaign: string, page: string, start: string, end: string): Promise<string>;
  ad(name: string, adset: string, creative: string): Promise<string>;
  power(id: string, to: "ACTIVE" | "PAUSED" | "DELETED"): Promise<void>;
  budget(campaign: string, adsets: string[], total: number, currency: string, end: string): Promise<void>;
  status(campaign: string): Promise<Status>;
  results(campaign: string, goal: Goal, from: string, to: string): Promise<Row[]>;
  places(text: string): Promise<{ key: string; name: string; type: string }[]>;
  /** How many people Meta counts in an audience, from and to. Null while Meta has no number. */
  size?(a: Audience): Promise<{ from: number; to: number } | null>;
}
/** `later`: nobody knows whether it happened, or it could not be tried. Everything else is a clear no. */
export class AdsError extends Error { constructor(message: string, readonly later: boolean, readonly reconnect = false) { super(message); } }

const OBJECTIVE: Record<Goal, string> = { messages: "OUTCOME_ENGAGEMENT", visits: "OUTCOME_TRAFFIC", reach: "OUTCOME_AWARENESS", post: "OUTCOME_ENGAGEMENT" }, OPTIMISE: Record<Goal, string> = { messages: "CONVERSATIONS", visits: "LINK_CLICKS", reach: "REACH", post: "POST_ENGAGEMENT" };
/** How Meta names each result in its report. Not confirmed with a real account yet. */
const ACTION: Record<Goal, string | null> = { messages: "onsite_conversion.messaging_conversation_started_7d", visits: "link_click", reach: null, post: "post_engagement" };
const EDGE: Record<Kind, string> = { campaign: "campaigns", image: "adimages", creative: "adcreatives", adset: "adsets", ad: "ads" };

/** Whom Meta is asked to show it to. Interests are notes of the owner and are not sent. */
const people = (a: Audience) => ({ geo_locations: { ...(a.places.length ? {} : { countries: a.countries }), ...(a.places.some((p) => p.type === "city") ? { cities: a.places.filter((p) => p.type === "city").map((p) => ({ key: p.key })) } : {}), ...(a.places.some((p) => p.type === "region") ? { regions: a.places.filter((p) => p.type === "region").map((p) => ({ key: p.key })) } : {}) }, age_min: a.ageMin, age_max: a.ageMax, ...(a.gender === "all" ? {} : { genders: [a.gender === "men" ? 1 : 2] }) });

export function meta(token: string, accountId: string, instagram: string | null): Platform {
  if (!/^\d{5,25}$/.test(accountId)) throw new AdsError("This advertising account has no valid number.", false);
  const act = `act_${accountId}`, s = (o: unknown) => JSON.stringify(o);
  const call = async (method: "GET" | "POST", path: string, p: Record<string, string>): Promise<Record<string, unknown>> => {
    const url = withAppSecretProof(`${facebookGraphBase()}/${facebookVersion()}/${path}${method === "GET" ? `?${new URLSearchParams(p)}` : ""}`, token); let res: Response;
    try { res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(method === "POST" ? { body: new URLSearchParams(p) } : {}), redirect: "error", signal: AbortSignal.timeout(45_000) }); } catch { throw new AdsError("Meta did not answer.", true); }
    const j = (await res.json().catch(() => null)) as Record<string, unknown> | null; if (res.ok && j) return j; if (res.ok) throw new AdsError("Meta's answer could not be read.", true);
    const e = (j?.error ?? {}) as { message?: string; code?: number; error_user_msg?: string; is_transient?: boolean }, text = redactMeta(e.error_user_msg ?? e.message ?? "").slice(0, 300);
    if (e.code === 190) throw new AdsError("Meta no longer accepts the sign-in. Connect the advertising account again.", false, true);
    if (res.status >= 500 || e.is_transient || [1, 2, 4, 17, 32, 613].includes(e.code ?? 0) || (e.code ?? 0) >= 80000) throw new AdsError("Meta is busy.", true);
    throw new AdsError(e.code === 10 || (e.code ?? 0) >= 200 && (e.code ?? 0) < 300 ? `Meta did not give permission. ${text}`.trim() : `Meta refused it. ${text}`.trim(), false);
  };
  const made = async (path: string, p: Record<string, string>) => { const r = await call("POST", path, p); if (!/^\d+$/.test(String(r.id ?? ""))) throw new AdsError("Meta's answer has no number in it.", true); return String(r.id); };
  const pages = async (path: string, p: Record<string, string>) => { const out: Record<string, unknown>[] = []; let after = ""; for (let i = 0; i < 20; i++) { const r = await call("GET", path, { ...p, limit: "200", ...(after ? { after } : {}) }), g = r.paging as { next?: string; cursors?: { after?: string } } | undefined; out.push(...((r.data ?? []) as Record<string, unknown>[])); if (!g?.next || !g.cursors?.after) break; after = g.cursors.after; } return out; };
  return {
    async account() { const r = await call("GET", act, { fields: "name,currency,account_status,min_daily_budget,funding_source" }), cur = String(r.currency ?? ""); return { name: String(r.name ?? act), currency: cur, active: Number(r.account_status) === 1, funded: Boolean(r.funding_source), minDaily: r.min_daily_budget ? major(Number(r.min_daily_budget), cur) : null }; },
    async find(kind, name, campaign) { if (kind === "image") return null; const r = await pages(kind === "adset" || kind === "ad" ? `${campaign}/${EDGE[kind]}` : `${act}/${EDGE[kind]}`, { fields: "id,name" }); return (r.find((x) => x.name === name)?.id as string | undefined) ?? null; },
    campaign: (c, name) => made(`${act}/campaigns`, { name, objective: OBJECTIVE[c.goal], status: "PAUSED", special_ad_categories: s(c.special === "none" ? [] : [c.special]), ...(c.special === "none" ? {} : { special_ad_category_country: s([...new Set(c.audiences.flatMap((a) => a.countries))]) }), lifetime_budget: String(minor(c.total, c.currency)), bid_strategy: "LOWEST_COST_WITHOUT_CAP" }),
    async image(file) { const r = await call("POST", `${act}/adimages`, { bytes: fs.readFileSync(file).toString("base64") }), h = Object.values((r.images ?? {}) as Record<string, { hash?: string }>)[0]?.hash; if (!h) throw new AdsError("Meta did not take the picture.", false); return h; },
    creative: (c, i, name, page, image, link) => made(`${act}/adcreatives`, i.post_ref ? { name, object_story_id: i.post_ref } : { name, object_story_spec: s({ page_id: page, ...(instagram ? { instagram_user_id: instagram } : {}), link_data: { message: i.body, name: i.headline || undefined, image_hash: image, link: c.goal === "messages" ? "https://api.whatsapp.com/send" : link ?? `https://www.facebook.com/${page}`, ...(c.goal === "reach" ? {} : { call_to_action: c.goal === "messages" ? { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP" } } : { type: "LEARN_MORE", value: { link } } }) } }) }),
    adset: (c, a, name, campaign, page, start, end) => made(`${act}/adsets`, { name, campaign_id: campaign, status: "ACTIVE", billing_event: "IMPRESSIONS", optimization_goal: OPTIMISE[c.goal], start_time: start, end_time: end, ...(c.goal === "messages" ? { destination_type: "WHATSAPP" } : c.goal === "post" ? { destination_type: "ON_POST" } : {}), ...(c.goal === "messages" || c.goal === "reach" ? { promoted_object: s({ page_id: page }) } : {}),
      targeting: s({ ...people(a), targeting_automation: { advantage_audience: 0 } }) }),
    ad: (name, adset, creative) => made(`${act}/ads`, { name, adset_id: adset, creative: s({ creative_id: creative }), status: "ACTIVE" }),
    async power(id, to) { const r = await call("POST", id, { status: to }); if (r.success !== true) throw new AdsError("Meta did not confirm it.", true); },
    async budget(campaign, adsets, total, currency, end) { const ok = (r: Record<string, unknown>) => { if (r.success !== true) throw new AdsError("Meta did not confirm it.", true); }; ok(await call("POST", campaign, { lifetime_budget: String(minor(total, currency)) })); for (const id of adsets) ok(await call("POST", id, { end_time: end })); },
    async status(campaign) { const c = await call("GET", campaign, { fields: "effective_status" }), ads = await pages(`${campaign}/ads`, { fields: "id,effective_status,ad_review_feedback" }); return { campaign: String(c.effective_status ?? ""), ads: new Map(ads.map((a) => { const g = (a.ad_review_feedback as { global?: Record<string, string> } | undefined)?.global; return [String(a.id), { status: String(a.effective_status ?? ""), why: g ? redactMeta(Object.keys(g).join(", ")).slice(0, 300) : null }]; })) }; },
    async results(campaign, goal, from, to) { const r = await pages(`${campaign}/insights`, { level: "ad", time_increment: "1", time_range: s({ since: from, until: to }), fields: "ad_id,adset_id,spend,impressions,reach,inline_link_clicks,actions" }), n = (v: unknown) => Math.max(0, Math.round(Number(v ?? 0))) || 0; return r.map((x) => ({ ad: String(x.ad_id), adset: String(x.adset_id), day: String(x.date_start), spend: Number(x.spend ?? 0), impressions: n(x.impressions), reach: n(x.reach), clicks: n(x.inline_link_clicks), results: goal === "reach" ? n(x.reach) : n(((x.actions ?? []) as { action_type: string; value: string }[]).find((a) => a.action_type === ACTION[goal])?.value) })); },
    async places(text) { const r = await call("GET", "search", { type: "adgeolocation", location_types: s(["city", "region"]), q: text, limit: "8" }); return ((r.data ?? []) as { key: string; name: string; region?: string; country_name?: string; type: string }[]).map((p) => ({ key: String(p.key), name: [p.name, p.type === "city" ? p.region : null, p.country_name].filter(Boolean).join(", "), type: p.type })); },
    async size(a) { const r = await call("GET", `${act}/reachestimate`, { targeting_spec: s(people(a)) }), d = (Array.isArray(r.data) ? r.data[0] : r.data) as { users_lower_bound?: number; users_upper_bound?: number; estimate_ready?: boolean } | undefined, from = Number(d?.users_lower_bound), to = Number(d?.users_upper_bound); return d?.estimate_ready === false || !(from >= 0) || !(to > 0) ? null : { from, to }; },
  };
}

/** For trying things out on a developer's computer. Invents numbers, touches nothing, and is refused in production. */
export function practice(c: { currency: string; total: string; starts_on: string; ends_on: string }, adsOf: () => Promise<{ ad: string; adset: string }[]>): Platform {
  let n = 0; const id = async () => `9${Date.now()}${n++}`;
  return { account: async () => ({ currency: c.currency, active: true, funded: true, minDaily: null, name: "Practice" }), find: async () => null, campaign: id, image: id, creative: id, adset: id, ad: id, power: async () => {}, budget: async () => {}, places: async () => [],
    status: async () => ({ campaign: "ACTIVE", ads: new Map((await adsOf()).map((a) => [a.ad, { status: "ACTIVE", why: null }])) }),
    async results(_id, goal, from, to) { const out: Row[] = [], ads = await adsOf(), perDay = Number(c.total) / (Math.round((Date.parse(c.ends_on) - Date.parse(c.starts_on)) / 864e5) + 1) / Math.max(1, ads.length); for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) ads.forEach((a, i) => { const spend = Math.round(perDay * 90) / 100, impressions = 900 + i * 130, clicks = 24 + i * 6; out.push({ ...a, day: new Date(t).toISOString().slice(0, 10), spend, impressions, reach: Math.round(impressions * 0.8), clicks, results: goal === "reach" ? Math.round(impressions * 0.8) : goal === "visits" ? clicks : 3 + i * 2 }); }); return out; } };
}
