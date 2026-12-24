import { afterEach, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { MockLanguageModelV4 } from "ai/test";
import { q, q1 } from "@/lib/db";
import { createProvider } from "@/ai/config";
import { setModelFactory } from "@/ai/providers";
import { ingestUpload } from "@/domain/assets";
import { addBytes, clearHostingCache, hostingTick, limits, mayServe, setLimits, usage } from "@/domain/hosting";
import { catalogue, publicImage, submitForm, type PageContentT } from "@/domain/pages";
import { createSite, deleteSite, duplicateSite, fingerprint, getSite, hasChanges, publicSite, publishSite, sitemap, takeOffline, updateSite } from "@/domain/sites";
import { exportSite } from "@/domain/site-export";
import { recordVisit, traffic } from "@/domain/site-stats";
import { generateSite } from "@/domain/site-ai";
import { recordFacts } from "@/agents/dna";
import { detect } from "@/domain/radar";
import { metricValue } from "@/domain/metrics";
import { resetDb, seedImageAsset, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string;
const page = (blocks: PageContentT["blocks"], extra: Partial<PageContentT> = {}): PageContentT => ({ description: null, privacyUrl: "https://example.com/p", blocks, ...extra });
const hero = { type: "hero" as const, headline: "Bread every morning", text: null, button: null };
const form = { type: "form" as const, heading: "Ask", button: "Send", thanks: "Thanks", marketing: false, fields: [{ key: "email", label: "Email", type: "email" as const, required: true, options: [] }] };
const make = (slug: string, blocks: PageContentT["blocks"] = [hero, form], w = ws, extra: Partial<PageContentT> = {}) => createSite(w, "user:t", { name: "Bakery", slug, template: "business", pages: [{ path: "", title: "Home", content: page(blocks, extra) }, { path: "more", title: "More", content: page([hero]) }] });
let n = 0;
const image = async (w = ws) => { const id = await seedImageAsset(w, 400 + ++n, 400); // identical pictures share one asset
  await q(`UPDATE assets SET rights_confirmed=true WHERE id=$1`, [id]); return id; };

beforeEach(async () => { await resetDb(); clearHostingCache(); owner = await seedOwner(); ws = await seedWorkspace(owner); other = await seedWorkspace(owner, "Brand B"); });
afterEach(() => setModelFactory(null as never));

describe("hosting limits", () => {
  it("refuses another website at the limit, including copies, and only for that brand", async () => {
    await setLimits(owner, { workspaceId: ws, sites: 1, storageMb: null, bandwidthMb: null });
    const s = await make("one");
    await expect(make("two")).rejects.toMatchObject({ code: "SITE_LIMIT" });
    await expect(duplicateSite(ws, "user:t", s.id, { name: "Copy", slug: "copy-1" })).rejects.toMatchObject({ code: "SITE_LIMIT" });
    await expect(make("other-one", [hero], other)).resolves.toBeTruthy();
    expect((await limits(other)).custom).toBe(false);
  });
  it("refuses an upload that would pass the storage limit", async () => {
    await setLimits(owner, { workspaceId: ws, sites: null, storageMb: 0, bandwidthMb: null });
    const png = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#fff" } }).png().toBuffer();
    await expect(ingestUpload(ws, owner, { name: "a.png", data: png }, true)).rejects.toMatchObject({ code: "STORAGE_FULL" });
    await expect(ingestUpload(other, owner, { name: "a.png", data: png }, true)).resolves.toBeTruthy();
    expect((await usage(other)).storageMb).toBeGreaterThan(0);
  });
  it("stops images at the limit, pages at twice the limit, and warns once per level", async () => {
    await setLimits(owner, { workspaceId: ws, sites: null, storageMb: null, bandwidthMb: 10 });
    const at = async (mb: number) => { await q(`DELETE FROM hosting_usage`); await addBytes(ws, mb * 1048576); clearHostingCache(); return [await mayServe(ws, "image"), await mayServe(ws, "page")]; };
    expect(await at(9)).toEqual([true, true]);
    expect(await hostingTick()).toEqual({ warned: 1 }); expect(await hostingTick()).toEqual({ warned: 0 });
    expect(await at(10)).toEqual([false, true]);
    expect(await at(20)).toEqual([false, false]);
    expect(await mayServe(other, "page")).toBe(true);
    expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND kind='hosting_limit'`, [ws])).toHaveLength(1);
  });
});

describe("website results", () => {
  it("counts per day and source, leaves robots out of visits, and links later orders to earlier answers", async () => {
    const s = await make("shop"); await publishSite(ws, owner, s.id);
    const p = (await publicSite("shop", ""))!;
    await recordVisit(p, { source: "search", device: "mobile" }); await recordVisit(p, { source: "search", device: "mobile" });
    await recordVisit(p, { source: "whatsapp", device: "unknown" }); await recordVisit(p, { source: "direct", device: "bot" });
    await submitForm(p.slug, { answers: { email: "ada@example.com" } });
    const contact = (await q1<{ id: string }>(`SELECT id FROM contacts WHERE email='ada@example.com'`))!.id;
    const order = (ref: string, at: string) => q(`INSERT INTO commerce_orders(workspace_id, external_ref, contact_id, status, total, currency, source, occurred_at) VALUES ($1,$2,$3,'paid',5000,'NGN','owner_entered',now() + $4::interval)`, [ws, ref, contact, at]);
    await order("before", "-1 day"); await order("after", "1 second");
    const t = await traffic(ws, s.id);
    expect([t.visits, t.answers]).toEqual([3, 1]);
    expect(t.sources).toEqual([{ source: "search", views: 2 }, { source: "whatsapp", views: 1 }]);
    expect(t.buyers).toEqual([{ currency: "NGN", people: 1, orders: 1, total: 5000 }]);
    expect((await traffic(other, s.id)).visits).toBe(0);
    expect((await usage(ws)).views).toBe(3);
    expect((await recordFacts(ws)).some((f) => f.statement === "Website Bakery: 3 visits and 1 answers in 30 days")).toBe(true);
    // Today is still running, so the metric compares whole days only.
    await q(`UPDATE page_traffic SET day=day-1`); await q(`UPDATE site_submissions SET created_at=created_at - interval '1 day'`);
    expect(await metricValue(ws, "website_rate")).toBeCloseTo(1 / 3);
  });
});

describe("branding, products and search settings", () => {
  it("shows a logo, share image and product covers only while they are on a live page", async () => {
    const logo = await image(), cover = await image(), share = await image(), foreign = await image(other);
    const id = await seedProduct(ws, { coverAssetId: cover }); await q(`UPDATE products SET price=4500, currency='NGN' WHERE id=$1`, [id]);
    await seedProduct(other, { coverAssetId: foreign });
    const s = await make("brandy", [hero, { type: "products", heading: "Shop", productIds: [], button: "Buy" }], ws, { seo: { title: "Best bread", image: share, hidden: false } });
    for (const x of [logo, cover, share]) expect(await publicImage(x)).toBeNull();
    const l = await getSite(ws, s.id), before = fingerprint(l);
    await updateSite(ws, "user:t", s.id, { settings: { ...l.site.settings, logo } });
    expect(fingerprint(await getSite(ws, s.id))).not.toBe(before);
    await publishSite(ws, owner, s.id);
    for (const x of [logo, cover, share]) expect(await publicImage(x, "brandy")).toBeTruthy();
    expect(await publicImage(foreign)).toBeNull();
    const c = (await publicSite("brandy", ""))!.content;
    expect(await catalogue(ws, c)).toMatchObject([{ id, price: "NGN 4,500", image: cover, url: "https://example.com/money-mechanics" }]);
    await q(`UPDATE products SET status='ARCHIVED' WHERE id=$1`, [id]);
    expect(await catalogue(ws, c)).toEqual([]); expect(await publicImage(cover)).toBeNull();
    // Another brand's image or product can never be shown.
    await updateSite(ws, "user:t", s.id, { settings: { ...l.site.settings, logo: foreign } });
    await expect(publishSite(ws, owner, s.id)).rejects.toMatchObject({ code: "NOT_READY" });
    const theirs = (await q1<{ id: string }>(`SELECT id FROM products WHERE workspace_id=$1`, [other]))!.id;
    expect(await catalogue(ws, page([{ type: "products", heading: null, productIds: [theirs], button: "Buy" }]))).toEqual([]);
  });
  it("keeps a page out of the sitemap when it is hidden, and reads releases made before logos existed", async () => {
    const s = await make("quiet", [hero], ws, { seo: { title: null, image: null, hidden: true } }); await publishSite(ws, owner, s.id);
    expect((await sitemap("quiet"))!.paths).toEqual(["more"]);
    await q(`UPDATE site_releases SET data=data #- '{settings,logo}'`); await q(`UPDATE sites SET settings=settings - 'logo'`);
    expect(await hasChanges(await getSite(ws, s.id))).toBe(false);
    expect((await publicSite("quiet", ""))!.settings.logo).toBeNull();
  });
});

describe("copy, export and delete", () => {
  it("copies the draft only, and deletes only an offline website of the same brand", async () => {
    const s = await make("orig"); await publishSite(ws, owner, s.id);
    const d = await duplicateSite(ws, "user:t", s.id, { name: "Second", slug: "second" }), copy = await getSite(ws, d.id);
    expect(copy.site.live_release).toBeNull(); expect(copy.pages.map((p) => p.path)).toEqual(["", "more"]);
    await expect(duplicateSite(other, "user:t", s.id, { name: "Theft", slug: "theft" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteSite(ws, owner, s.id)).rejects.toMatchObject({ code: "STILL_LIVE" });
    await expect(deleteSite(other, owner, d.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await submitForm((await publicSite("orig", ""))!.slug, { answers: { email: "keep@example.com" } });
    await takeOffline(ws, owner, s.id); await deleteSite(ws, owner, s.id);
    expect(await q1(`SELECT 1 FROM contacts WHERE email='keep@example.com'`)).toBeTruthy();
    expect(await q(`SELECT 1 FROM site_pages WHERE site_id=$1`, [s.id])).toHaveLength(0);
  });
  it("exports the live release as escaped, working files", async () => {
    const pic = await image();
    const s = await make("files", [{ ...hero, headline: `<script>alert("x")</script>`, button: { label: "More", href: "/more" } }, { type: "image", assetId: pic, alt: `A "loaf"`, caption: null }, form]);
    await expect(exportSite(ws, s.id)).rejects.toMatchObject({ code: "NOT_LIVE" });
    await publishSite(ws, owner, s.id);
    const z = (await exportSite(ws, s.id)).data, text = z.toString("latin1");
    for (const n of ["index.html", "more.html", "style.css", `images/${pic}.webp`, "README.txt"]) expect(text).toContain(n);
    expect(text).toContain("&lt;script&gt;"); expect(text).not.toContain("<script>"); expect(text).toContain(`href="more.html"`); expect(text).toContain("/s/files#form");
    await expect(exportSite(other, s.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("agents and Radar", () => {
  it("suggests a website only with evidence and only while none exists", async () => {
    expect((await detect(ws)).map((x) => x.key)).not.toContain("need_website");
    await seedProduct(ws);
    for (let i = 0; i < 10; i++) await q(`INSERT INTO contacts(workspace_id, email, source) VALUES ($1,$2,'owner')`, [ws, `c${i}@example.com`]);
    expect((await detect(ws)).find((x) => x.key === "need_website")).toMatchObject({ kind: "website", metric: "leads" });
    await make("now");
    expect((await detect(ws)).map((x) => x.key)).not.toContain("need_website");
  });
  it("suggests a landing page for a product people click, and a test for a page that does not convert", async () => {
    const id = await seedProduct(ws), l = (await q1<{ id: string }>(`INSERT INTO tracked_links(workspace_id, code, destination_url, product_id) VALUES ($1,'abcdef1','https://example.com/x',$2) RETURNING id`, [ws, id]))!.id;
    await q(`INSERT INTO link_clicks(link_id, device) SELECT $1, 'mobile' FROM generate_series(1,30)`, [l]);
    expect((await detect(ws)).map((x) => x.key)).toContain(`need_landing:${id}`);
    const s = await make("mm-book", [{ ...hero, headline: "Money Mechanics" }, form]); await publishSite(ws, owner, s.id);
    const p = (await publicSite("mm-book", ""))!; await q(`INSERT INTO page_traffic VALUES ($1, current_date - 1, 'search', 'mobile', 250)`, [p.id]);
    const keys = (await detect(ws)).map((x) => x.key);
    expect(keys).not.toContain(`need_landing:${id}`); expect(keys).toContain(`weak_page:${p.id}`);
  });
  it("writes a draft from a description, keeps invented numbers out and never publishes (SIMULATED model)", async () => {
    const plan = { pages: [{ path: "home", title: "Home", description: "", sections: [{ kind: "headline", heading: "Trusted by 9000 families", text: "Open since 2015", items: [], linkLabel: "Order", linkTo: "/contact" }] }, { path: "contact", title: "Contact", description: "", sections: [{ kind: "contact", heading: "", text: "", items: [], linkLabel: "", linkTo: "" }] }] };
    const usage = { inputTokens: { total: 40, noCache: 40, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 12, text: 12, reasoning: undefined } };
    let calls = 0;
    setModelFactory((p, model) => new MockLanguageModelV4({ provider: p.kind, modelId: model, doGenerate: async () => { calls++; return { content: [{ type: "text", text: JSON.stringify(plan) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }; } }));
    const input = { name: "Ada Bakes", slug: "ada-bakes", about: "A bakery in Ibadan, open since 2015, for families." };
    await expect(generateSite(ws, owner, input)).rejects.toBeTruthy(); expect(calls).toBe(0); // no provider connected
    await createProvider(ws, owner, { kind: "openai", label: "Mock", apiKey: "sk-test-1234567890", lightModel: "m", strongModel: "m", isPaid: false });
    const r = await generateSite(ws, owner, input), l = await getSite(ws, r.id);
    expect(l.site.live_release).toBeNull(); expect(l.pages.map((p) => p.path)).toEqual(["", "contact"]);
    expect(l.pages[0]!.content.blocks[0]).toMatchObject({ headline: "Trusted by [check this number] families", text: "Open since 2015", button: { href: "/contact" } });
    await expect(publishSite(ws, owner, r.id)).rejects.toMatchObject({ code: "NOT_READY" });
    await setLimits(owner, { workspaceId: ws, sites: 1, storageMb: null, bandwidthMb: null });
    await expect(generateSite(ws, owner, { ...input, slug: "second-one" })).rejects.toMatchObject({ code: "SITE_LIMIT" }); expect(calls).toBe(1);
  });
});
