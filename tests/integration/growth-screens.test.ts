import { beforeEach, describe, expect, it } from "vitest";
import { change } from "@/ads/ads";
import type { Platform } from "@/ads/platform";
import type { Audience } from "@/ads/rules";
import { creativeOp, creatives, batchOf, CreativeInput } from "@/growth/creatives";
import { breakout, gains, growth, related, rivals, shares, topics } from "@/growth/market";
import { leadNumbers, people } from "@/growth/people";
import { move, project, ratesOf, type Week } from "@/growth/plan-math";
import { campaignRows, channelOf, channels, dailyNumbers, GrowthInput, growthOp, sumDays } from "@/growth/screens";
import { monthOf, months } from "@/growth/budget";
import { segmentIdeas } from "@/growth/targets";
import { ENOUGH, tests } from "@/growth/tests";
import { changeOf } from "@/components/screen";
import { q, q1 } from "@/lib/db";
import { resetDb, seedConnection, seedImageAsset, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, a: { id: string; timezone: string }, b: { id: string; timezone: string };
const op = (ws: typeof a, raw: unknown) => growthOp(ws, `user:${owner}`, GrowthInput.parse(raw)), made = (ws: typeof a, raw: unknown) => creativeOp(ws, CreativeInput.parse(raw));
const contact = async (ws: string, email: string, lifecycle = "lead") => (await q1<{ id: string }>(`INSERT INTO contacts(workspace_id, email, lifecycle, source) VALUES ($1,$2,$3,'owner') RETURNING id`, [ws, email, lifecycle]))!.id;
async function ad(ws: string, o: { name?: string; platform?: string; channel?: string; state?: string; items?: [views: number, clicks: number][] } = {}) {
  const c = (await q1<{ id: string }>(`INSERT INTO ad_campaigns(workspace_id, name, channel, platform, goal, currency, total, starts_on, ends_on, state, audiences, guards, approved_by, approved_at, approved_hash) VALUES ($1,$2,$3,$4,'visits','NGN',70000,current_date-10,current_date+5,$5,$6,'{"noResult":true,"weakAd":true,"maxCost":null}',$7,now(),'x') RETURNING id`, [ws, o.name ?? "Gown ads", o.channel ?? "manual", o.platform ?? "TikTok", o.state ?? "running", JSON.stringify([{ key: "a", name: "Lagos women", countries: ["NG"], places: [], ageMin: 25, ageMax: 45, gender: "women" }]), owner]))!.id;
  for (const [n, [views, clicks]] of (o.items ?? [[1000, 50]]).entries()) { const i = (await q1<{ id: string }>(`INSERT INTO ad_items(workspace_id, campaign_id, label, headline, body) VALUES ($1,$2,$3,$4,'Words') RETURNING id`, [ws, c, "ABC"[n], `Headline ${"ABC"[n]}`]))!.id; await q(`INSERT INTO ad_days(workspace_id, campaign_id, item_id, audience, day, spend, impressions, clicks, results, source) VALUES ($1,$2,$3,'a',current_date-1,5000,$4,$5,$6,'typed')`, [ws, c, i, views, clicks, Math.round(clicks / 5)]); } return c;
}
beforeEach(async () => { await resetDb(); owner = await seedOwner(); a = { id: await seedWorkspace(owner, "Brand A"), timezone: "Africa/Lagos" }; b = { id: await seedWorkspace(owner, "Brand B"), timezone: "Africa/Lagos" }; });

describe("the small steps of the growth screens", () => {
  it("keeps one goal for each campaign, and never for another brand's", async () => {
    const id = await ad(a.id); await op(a, { op: "goal", kind: "ad", id, measure: "clicks", target: 200 }); await op(a, { op: "goal", kind: "ad", id, measure: "clicks", target: 100 }); const [r] = await campaignRows(a, null); expect(r!.goal).toMatchObject({ measure: "clicks", target: 100, done: 50 });
    await expect(op(b, { op: "goal", kind: "ad", id, measure: "clicks", target: 5 })).rejects.toMatchObject({ status: 404 }); await expect(op(a, { op: "goal", kind: "ad", id, measure: "posts", target: 5 })).rejects.toMatchObject({ status: 404 });
    await op(a, { op: "goal", kind: "ad", id, measure: "clicks", target: null }); expect((await campaignRows(a, null))[0]!.goal).toBeNull(); expect(await campaignRows(b, null)).toEqual([]);
  });
  it("qualifies a lead once, and adds a tag only to own customers", async () => {
    const mine = await contact(a.id, "ada@x.test"), theirs = await contact(b.id, "bola@x.test"); await op(a, { op: "qualify", contactId: mine }); await op(a, { op: "qualify", contactId: mine }); expect(await q(`SELECT stage FROM deals WHERE workspace_id=$1`, [a.id])).toEqual([{ stage: "qualified" }]); await expect(op(a, { op: "qualify", contactId: theirs })).rejects.toMatchObject({ status: 404 });
    await op(a, { op: "tag", ids: [mine, theirs], tag: "VIP" }); await op(a, { op: "tag", ids: [mine], tag: "VIP" }); expect((await people(a.id, {})).rows[0]).toMatchObject({ stage: "qualified", tags: ["VIP"] }); expect((await people(b.id, {})).rows[0]!.tags).toEqual([]);
    expect(await leadNumbers(a.id)).toMatchObject({ leads: 1, qualified: 1, customers: 0, all: 1 }); expect((await people(a.id, { find: "%" })).total).toBe(0);
  });
  it("follows a phrase and stops again without losing its numbers", async () => { await op(a, { op: "phrase.add", phrase: "  Houses in Lekki " }); await op(a, { op: "phrase.add", phrase: "houses in lekki" }); expect(await q(`SELECT keyword, tracked FROM seo_keywords WHERE workspace_id=$1`, [a.id])).toEqual([{ keyword: "houses in lekki", tracked: true }]); await op(b, { op: "phrase.remove", phrase: "houses in lekki" }); expect((await q1<{ t: boolean }>(`SELECT tracked t FROM seo_keywords`))!.t).toBe(true); await op(a, { op: "phrase.remove", phrase: "houses in lekki" }); expect((await q1<{ t: boolean }>(`SELECT tracked t FROM seo_keywords`))!.t).toBe(false); });
  it("saves a month's split that adds up, and spends nothing because of it", async () => {
    const m = { op: "month.save", month: "2027-01", currency: "NGN", total: 300000, shares: [{ key: "meta", percent: 60 }, { key: "tiktok", percent: 40 }] }; await op(a, m); await op(a, { ...m, total: 200000 }); expect(Number((await monthOf(a.id, "2027-01"))!.total)).toBe(200000); expect(await months(a.id)).toHaveLength(1); expect(await monthOf(b.id, "2027-01")).toBeNull();
    for (const shares of [[{ key: "meta", percent: 60 }], [{ key: "meta", percent: 50 }, { key: "meta", percent: 50 }]]) expect(GrowthInput.safeParse({ ...m, shares }).success).toBe(false); expect(await q(`SELECT 1 FROM ad_campaigns`)).toEqual([]);
  });
});

describe("numbers", () => {
  it("leaves practice ads and other brands out, and gives each channel its own", async () => {
    await ad(a.id); await ad(a.id, { channel: "practice", platform: "Practice", name: "Play" }); await ad(b.id, { platform: "YouTube" }); const d = await dailyNumbers(a, 30, "NGN"); expect(d).toHaveLength(60); expect(sumDays(d.slice(30))).toMatchObject({ spend: 5000, clicks: 50 }); const c = await channels(a, 30, "NGN"); expect(c.filter((x) => x.spend > 0)).toEqual([expect.objectContaining({ key: "tiktok", spend: 5000 })]); expect(channelOf(null).name).toBe("No channel known");
  });
  it("compares only what can be compared", () => { expect(changeOf(110, 100)).toMatchObject({ text: "+10.0%", up: true, good: true }); expect(changeOf(5, 0)).toBeNull(); expect(changeOf(null, 3)).toBeNull(); expect(changeOf(0.12, 0.1, { kind: "points" })!.text).toBe("+2.0 pp"); expect(changeOf(120, 100, { goodUp: null })!.good).toBeNull(); expect(changeOf(80, 100, { goodUp: false })!.good).toBe(true); });
  it("moves one part of a plan and keeps the whole at 100", () => { const s = [{ key: "a", percent: 50 }, { key: "b", percent: 30 }, { key: "c", percent: 20 }]; for (const to of [0, 33, 51, 100, 140]) expect(move(s, "a", to).reduce((n, x) => n + x.percent, 0)).toBe(100); expect(move(s, "a", 0)).toEqual([{ key: "a", percent: 0 }, { key: "b", percent: 60 }, { key: "c", percent: 40 }]); expect(move([{ key: "a", percent: 100 }, { key: "b", percent: 0 }], "a", 40)[1]!.percent).toBe(60); expect(move([{ key: "a", percent: 100 }], "a", 10)[0]!.percent).toBe(100); });
  it("expects only what three weeks have shown, and names what it does not know", () => { const w = (key: string, clicks: number, i: number): Week => ({ key, week: `2027-01-0${i}`, spend: 1000, views: 10000, clicks }); expect(ratesOf([w("meta", 10, 1), w("meta", 20, 2)])).toEqual([]); const p = project(10000, [{ key: "meta", percent: 50 }, { key: "x", percent: 50 }], ratesOf([w("meta", 10, 1), w("meta", 20, 2), w("meta", 30, 3)])); expect(p).toMatchObject({ known: ["meta"], unknown: ["x"], clicks: [75, 125], views: [50000, 50000] }); expect(p.cpc).toEqual([40, 5000 / 75]); });
});

describe("ads that Torch draws", () => {
  it("makes three ads from approved facts, in any format, and keeps each brand's own", async () => {
    const product = await seedProduct(a.id, { coverAssetId: await seedImageAsset(a.id) }), { batch } = (await made(a, { op: "make", productId: product, format: "square", color: "#f26419", photos: [] })) as { batch: string }; let all = await batchOf(a.id, batch); expect(all.map((x) => [x.slot, x.format])).toEqual([[0, "square"], [1, "square"], [2, "square"]]);
    await made(a, { op: "look", batch, format: "vertical", color: "#f26419" }); await made(a, { op: "look", batch, format: "vertical", color: "#f26419" }); all = await batchOf(a.id, batch); expect(all).toHaveLength(6); const tall = all.find((x) => x.format === "vertical")!; expect(await q1(`SELECT width, height, kind FROM assets WHERE id=$1`, [tall.asset_id])).toEqual({ width: 1080, height: 1920, kind: "rendered_image" });
    const one = all[0]!; await made(a, { op: "edit", id: one.id, headline: "A new headline", sub: "", facts: ["One"], cta: "Order", body: "Text" }); const after = (await batchOf(a.id, batch)).filter((x) => x.slot === one.slot); expect(after.map((x) => x.headline)).toEqual(["A new headline", "A new headline"]); expect(after.every((x) => x.asset_id !== one.asset_id)).toBe(true);
    await made(a, { op: "save", id: one.id, saved: true }); expect(await creatives(a.id, { saved: true })).toHaveLength(1); expect(await creatives(b.id)).toEqual([]); for (const x of [{ op: "save", id: one.id, saved: false }, { op: "remove", id: one.id }, { op: "look", batch, format: "tall", color: "#000000" }]) await expect(made(b, x)).rejects.toMatchObject({ status: 404 });
    await expect(made(b, { op: "make", productId: product, format: "square", color: "#f26419", photos: [] })).rejects.toBeTruthy(); const ownB = await seedProduct(b.id); await expect(made(b, { op: "make", productId: ownB, format: "square", color: "#f26419", photos: [await seedImageAsset(a.id)] })).rejects.toMatchObject({ status: 404 });
    // A drawn ad can become a campaign. It is a draft, and nothing is spent.
    const id = String((await change(a, owner, "prepare", { creativeId: one.id, productId: product, total: 20000, days: 5 })).id); expect(await q1(`SELECT state FROM ad_campaigns WHERE id=$1`, [id])).toEqual({ state: "draft" }); expect((await q(`SELECT headline FROM ad_items WHERE campaign_id=$1`, [id])).some((x) => x.headline === "A new headline")).toBe(true);
    await made(a, { op: "remove", id: one.id }); expect(await batchOf(a.id, batch)).toHaveLength(4); expect((await q(`SELECT 1 FROM ai_usage`)).length).toBe(0);
  });
  it("says it when the words do not fit", async () => { const product = await seedProduct(a.id), { batch } = (await made(a, { op: "make", productId: product, format: "landscape", color: "#123456", photos: [] })) as { batch: string }, [x] = await batchOf(a.id, batch); await expect(made(a, { op: "edit", id: x!.id, headline: "W".repeat(160), sub: "W".repeat(300), facts: ["W".repeat(90), "W".repeat(90), "W".repeat(90)], cta: "W".repeat(40), body: "" })).rejects.toMatchObject({ code: "TEXT_OVERFLOW" }); expect((await batchOf(a.id, batch))[0]!.headline).toBe(x!.headline); });
});

describe("audiences and tests", () => {
  const who: Omit<Audience, "key"> & { key: string } = { key: "a", name: "Lagos", countries: ["NG"], places: [], ageMin: 20, ageMax: 40, gender: "all", interests: ["Fashion"], exclusions: ["Staff"] };
  it("proposes audiences only from own records", async () => { await ad(a.id); await seedProduct(a.id); await q(`INSERT INTO brand_audiences(workspace_id, name, description, locations, age_range, interests) VALUES ($1,'Young families','They look for a home.','{"Lekki, Lagos"}','28-45','{"Homes"}')`, [a.id]); const i = await segmentIdeas(a, "NG"); expect(i[0]).toMatchObject({ title: "Lagos women", why: expect.stringContaining("10 results in “Gown ads”") }); expect(i[1]).toMatchObject({ title: "Young families", data: { ageMin: 28, ageMax: 45, countries: ["NG"], places: [{ name: "Lagos", type: "typed" }] } }); expect(i[2]!.title).toMatch(/^Buyers of /); expect(await segmentIdeas(b, "NG")).toEqual([]); });
  it("shows a size only when Meta gives one (SIMULATED platform)", async () => {
    const asked: Audience[] = [], make = async () => ({ size: async (x: Audience) => { asked.push(x); return x.ageMin === 18 ? { from: 900, to: 1100 } : { from: 400, to: 600 }; } }) as unknown as Platform, ask = (audience: object) => change(a, owner, "audience.size", { audience }, { make }); expect(await ask(who)).toEqual({ ok: true, size: null }); expect(asked).toEqual([]);
    await seedConnection(a.id, { provider: "meta_ads", scopes: ["ads_management", "ads_read"] }); expect(await ask(who)).toEqual({ ok: true, size: { from: 400, to: 600 }, share: 0.5 }); expect(await ask({ ...who, places: [{ key: "ikeja", name: "Ikeja", type: "typed" }] })).toEqual({ ok: true, size: null }); expect(asked).toHaveLength(2);
  });
  it("names a winner only after enough views and a clear difference", async () => {
    await ad(a.id, { name: "Few", items: [[ENOUGH - 1, 10], [ENOUGH - 1, 90]] }); await ad(a.id, { name: "Clear", items: [[5000, 100], [5000, 250]] }); await ad(a.id, { name: "Same", items: [[5000, 100], [5000, 104]] }); await ad(a.id, { name: "Alone" }); await ad(a.id, { name: "Play", channel: "practice", items: [[5000, 1], [5000, 900]] }); const t = new Map((await tests(a)).map((x) => [x.name, x]));
    expect([...t.keys()].sort()).toEqual(["Clear", "Few", "Same"]); expect(t.get("Clear")).toMatchObject({ winner: "B", verdict: "Ad B gets 150% more clicks for the same views. This is hardly chance." }); expect(t.get("Few")!.winner).toBeNull(); expect(t.get("Same")!.winner).toBeNull(); expect(await tests(b)).toEqual([]);
  });
});

describe("competitors and topics", () => {
  it("counts new views only between two looks, and compares only full weeks", () => {
    const p = [{ day: "2027-01-01", views: 1000 }, { day: "2027-01-03", views: 1400 }, { day: "2027-01-04", views: 1300 }]; expect(gains(p, "2026-12-31", "2027-01-05")).toEqual([null, null, 200, 200, 0, null]);
    const day = (i: number) => new Date(Date.parse("2027-01-20") - i * 864e5).toISOString().slice(0, 10), r = (slow: number, fast: number, n: number) => ({ points: Array.from({ length: n }, (_, i) => n - 1 - i).reduce<{ day: string; views: number }[]>((x, i) => [...x, { day: day(i), views: (x.at(-1)?.views ?? 0) + (i < 7 ? fast : slow) }], []) }) as Parameters<typeof growth>[0];
    expect(growth(r(100, 200, 16), "2027-01-20", 7)).toMatchObject({ now: 1400, before: 700 }); expect(growth(r(100, 200, 9), "2027-01-20", 7)).toMatchObject({ now: 1400, before: null }); const s = shares([r(1, 300, 9), r(1, 100, 9)], day(1), day(0)); expect(s).toEqual([[75, 75], [25, 25]]);
  });
  it("reads channels and topics of this brand alone", async () => {
    const c = (await q1<{ id: string }>(`INSERT INTO competitors(workspace_id, platform, external_id, label) VALUES ($1,'youtube','UC1','Rival') RETURNING id`, [a.id]))!.id; for (const [d, v] of [[1, 100], [0, 160]]) await q(`INSERT INTO competitor_snapshots(competitor_id, subscribers, videos, views, recent, captured_at) VALUES ($1,5,2,$2,'[{"videoId":"abc","title":"Hi","likes":4}]', now() - make_interval(days => $3::int))`, [c, v, d]); const [r] = await rivals(a, 30); expect(r).toMatchObject({ label: "Rival", views: 160, recent: [{ id: "abc", title: "Hi", likes: 4, comments: null, views: null }] }); expect(r!.points.map((x) => x.views)).toEqual([100, 160]); expect(await rivals(b, 30)).toEqual([]);
    for (const [topic, scores] of [["lagos homes", [4, 5, 8]], ["new homes", [4, 4, 4]], ["old song", [9, 9]]] as const) for (const [i, s] of scores.entries()) await q(`INSERT INTO trend_topics(workspace_id, source, topic, score, examples, captured_at) VALUES ($1,'youtube:mostPopular:NG',$2,$3,$4, now() - make_interval(days => $5::int))`, [a.id, topic, s, JSON.stringify([{ title: `About ${topic}` }]), topic === "old song" ? 3 - i : 2 - i]);
    const t = await topics(a, 7, "NG"); expect(t.regions).toEqual(["NG"]); expect(t.list.map((x) => x.topic)).toEqual(["lagos homes", "new homes"]); expect(t.list[0]!.change).toBe(1); expect(breakout(t.list)!.topic).toBe("lagos homes"); expect(related(t.list[0]!, t.list)).toEqual(["new homes"]); expect((await topics(a, 7, "GH")).list).toEqual([]); expect((await topics(b, 7, null)).list).toEqual([]);
  });
});
