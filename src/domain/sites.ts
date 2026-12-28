import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { sha256Hex } from "@/lib/crypto";
import { AppError, notFound } from "@/lib/errors";
import { BACKGROUNDS, CORNERS, DEFAULT_LOOK, FONTS, type Look } from "@/lib/site-look";
import { assertCanAddSite } from "./hosting";
import { imageProblems, PageContent, publishProblems, type PageContentT, type PageRow } from "./pages";

/**
 * Websites. Editing never touches the public site: publishing writes a release holding the look, the menu and the exact
 * version of every page, in one transaction. Restoring an earlier release publishes its content again as a new release.
 */
const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const Settings = z.object({
  look: z.object({ accent: z.string().regex(/^#[0-9a-fA-F]{6}$/), background: z.enum(keys(BACKGROUNDS)), font: z.enum(keys(FONTS)), corners: z.enum(keys(CORNERS)) }).strict(),
  footer: z.string().trim().max(300).nullable(), privacyUrl: z.string().url().max(300).refine((u) => u.startsWith("https://"), "Use an https:// address").nullable(),
  logo: z.string().uuid().nullable().default(null),
}).strict();
export type SettingsT = z.infer<typeof Settings>;
export type SiteRow = { id: string; workspace_id: string; slug: string; name: string; settings: SettingsT; live_release: number | null; updated_at: Date };
export type Release = { name: string; settings: SettingsT; pages: { id: string; path: string; title: string; version: number; menu: boolean }[] };
export type SitePageRow = PageRow & { path: string; submissions: number };
export const MAX_PAGES = 30;
const Slug = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,40}$/, "Address: 3–41 letters, numbers or dashes");
const Path = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,40}$/, "Page address: letters, numbers or dashes");
const Title = z.string().trim().min(2).max(120);
/** Addresses the public site needs for itself. */
const RESERVED = ["sitemap", "robots", "api"];

const form = (heading: string, button: string, thanks: string, extra: { key: string; label: string; type: "long"; required: boolean; options: string[] }[] = []): PageContentT["blocks"][number] => ({ type: "form", heading, button, thanks, marketing: false, fields: [{ key: "name", label: "Name", type: "text", required: true, options: [] }, { key: "email", label: "Email", type: "email", required: true, options: [] }, ...extra] });
const message = { key: "message", label: "Message", type: "long" as const, required: true, options: [] };
type Draft = { path: string; title: string; content: PageContentT };
type Product = { name: string; about: string; price: string | null };
const c = (blocks: PageContentT["blocks"]): PageContentT => ({ description: null, privacyUrl: null, blocks });
const contact = (): Draft => ({ path: "contact", title: "Contact", content: c([{ type: "hero", headline: "Talk to us", text: "[How soon you reply, and other ways to reach you]", button: null }, form("Send a message", "Send", "Thank you. We will reply by email.", [message])]) });

/** Starters use your real products; everything Torch cannot know stays in [brackets], which blocks publishing. */
export const SITE_TEMPLATES: Record<string, { label: string; about: string; build: (brand: string, products: Product[]) => Draft[] }> = {
  business: { label: "Business", about: "Home, about, services, contact", build: (brand, products) => [
    { path: "", title: "Home", content: c([{ type: "hero", headline: "[The result your customer wants]", text: `[Who ${brand} helps, and how]`, button: { label: "Get in touch", href: "/contact" } }, { type: "points", heading: "What we do", items: (products.length ? products.slice(0, 4).map((p) => ({ title: p.name.slice(0, 80), text: p.about || null, href: "/services" as const })) : [{ title: "[Service one]", text: null, href: "/services" as const }, { title: "[Service two]", text: null, href: "/services" as const }]) }]) },
    { path: "about", title: "About", content: c([{ type: "hero", headline: `About ${brand}`.slice(0, 120), text: "[Why you started]", button: null }, { type: "text", heading: "Our story", body: "[Two or three honest paragraphs: who you are, what you believe, and proof you can show]" }]) },
    { path: "services", title: "Services", content: c([{ type: "hero", headline: "Services", text: null, button: { label: "Ask a question", href: "/contact" } }, { type: "points", heading: null, items: products.length ? products.slice(0, 8).map((p) => ({ title: p.name.slice(0, 80), text: [p.about, p.price].filter(Boolean).join(" ").slice(0, 240) || null })) : [{ title: "[Service]", text: "[What is included and what it costs]" }] }]) },
    contact()] },
  shop: { label: "Products", about: "Home, products, questions, contact", build: (brand, products) => [
    { path: "", title: "Home", content: c([{ type: "hero", headline: "[Why people buy from you]", text: `[What ${brand} makes]`, button: { label: "See products", href: "/products" } }]) },
    { path: "products", title: "Products", content: c(products.length ? products.slice(0, 5).flatMap((p): PageContentT["blocks"] => [{ type: "text", heading: p.name.slice(0, 120), body: p.about || "[What it is and who it is for]" }, ...(p.price ? [{ type: "price" as const, label: p.name.slice(0, 80), price: p.price, note: null }] : [])]) : [{ type: "text", heading: "[Product]", body: "[What it is and who it is for]" }, { type: "price", label: "[Product]", price: "[Price]", note: null }]) },
    { path: "questions", title: "Questions", content: c([{ type: "hero", headline: "Questions and answers", text: null, button: null }, { type: "faq", items: [{ q: "How does delivery work?", a: "[Your answer]" }, { q: "Can I return an order?", a: "[Your answer]" }] }]) },
    contact()] },
  fashion: { label: "Fashion", about: "Home, collection, how to order, order form", build: (brand, products) => [
    { path: "", title: "Home", content: c([{ type: "hero", headline: "[What you make and who wears it]", text: `[What makes ${brand} different]`, button: { label: "Start an order", href: "/order" } }, { type: "points", heading: "How it works", items: [{ title: "Tell us what you want", text: "Send the style, size, colour and the date you need it." }, { title: "Confirm your order", text: "Check the items, the total and the deposit before we start." }, { title: "Collect it or have it delivered", text: "[Where you deliver and what it costs]" }] }]) },
    { path: "collection", title: "Collection", content: c(products.length ? [{ type: "hero", headline: "Collection", text: null, button: { label: "Start an order", href: "/order" } }, { type: "points", heading: null, items: products.slice(0, 8).map((p) => ({ title: p.name.slice(0, 80), text: [p.about, p.price].filter(Boolean).join(" ").slice(0, 240) || null })) }] : [{ type: "hero", headline: "Collection", text: null, button: { label: "Start an order", href: "/order" } }, { type: "points", heading: null, items: [{ title: "[Style]", text: "[Sizes, colours and price]" }] }]) },
    { path: "questions", title: "How to order", content: c([{ type: "faq", items: [{ q: "How long does sewing take?", a: "[Your usual time, and your time for urgent orders]" }, { q: "How do I send my measurements?", a: "[Come in to be measured, or send them on WhatsApp]" }, { q: "How much is the deposit?", a: "[Your deposit]" }, { q: "What if it does not fit?", a: "[Your alteration rule]" }] }]) },
    { path: "order", title: "Start an order", content: c([{ type: "form", heading: "What would you like?", button: "Send my request", thanks: "Thank you. We will reply with the price and the date before you pay anything.", marketing: false, fields: [{ key: "name", label: "Name", type: "text", required: true, options: [] }, { key: "phone", label: "WhatsApp number, with country code", type: "phone", required: true, options: [] }, { key: "email", label: "Email", type: "email", required: false, options: [] }, { key: "item", label: "What do you want?", type: "long", required: true, options: [] }, { key: "size", label: "Size and colour", type: "text", required: false, options: [] }, { key: "date", label: "When do you need it?", type: "text", required: true, options: [] }] }]) }] },
  portfolio: { label: "Portfolio", about: "Home, work, contact", build: (brand) => [
    { path: "", title: "Home", content: c([{ type: "hero", headline: brand.slice(0, 120), text: "[What you do, in one sentence]", button: { label: "See my work", href: "/work" } }]) },
    { path: "work", title: "Work", content: c([{ type: "hero", headline: "Selected work", text: null, button: null }, { type: "points", heading: null, items: [{ title: "[Project]", text: "[The problem, what you did, the result]" }] }]) },
    contact()] },
};

async function products(workspaceId: string): Promise<Product[]> {
  return (await q<{ name: string; about: string | null; price: string | null; currency: string | null }>(`SELECT name, approved_description about, price::text, currency FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY created_at LIMIT 8`, [workspaceId]))
    .map((p) => ({ name: p.name, about: (p.about ?? "").trim().slice(0, 200), price: p.price && p.currency ? `${p.currency} ${Number(p.price).toLocaleString("en-GB")}` : null }));
}

/** A new website starts with the business's own privacy page, if it has one. */
const ownNotice = async (ws: string) => { const p = await import("./privacy"), u = p.noticeUrl(ws); return u.startsWith("https://") && (await p.current(ws)) ? u : null; };
export async function createSite(workspaceId: string, actor: string, raw: unknown) {
  const b = z.object({ name: z.string().trim().min(2).max(80), slug: Slug, template: z.enum(keys(SITE_TEMPLATES)), pages: z.array(z.object({ path: z.union([z.literal(""), Path]), title: Title, content: PageContent }).strict()).min(1).max(12).optional() }).strict().parse(raw);
  await assertCanAddSite(workspaceId);
  const drafts = b.pages ?? SITE_TEMPLATES[b.template]!.build(b.name, await products(workspaceId));
  if (drafts.filter((d) => d.path === "").length !== 1 || new Set(drafts.map((d) => d.path)).size !== drafts.length) throw new AppError("BAD_PAGES", "A website needs one home page and different addresses for the others", 422);
  const brand = (await q1<{ brand_settings: { accentColor?: string } }>(`SELECT brand_settings FROM workspaces WHERE id=$1`, [workspaceId]))?.brand_settings;
  const settings: SettingsT = { look: { ...DEFAULT_LOOK, ...(/^#[0-9a-fA-F]{6}$/.test(brand?.accentColor ?? "") ? { accent: brand!.accentColor! } : {}) }, footer: null, privacyUrl: await ownNotice(workspaceId), logo: null };
  return tx(async (k) => {
    const r = await q1<{ id: string }>(`INSERT INTO sites(workspace_id, slug, name, settings, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING RETURNING id`, [workspaceId, b.slug, b.name, JSON.stringify(settings), actor], k);
    if (!r) throw new AppError("SLUG_TAKEN", "That address is taken. Choose another.", 409);
    for (const [i, d] of drafts.entries()) await insertPage(k, workspaceId, actor, r.id, d, i);
    await audit({ workspaceId, actor, action: "site.create", entityType: "site", entityId: r.id, metadata: { slug: b.slug, pages: drafts.length } }, k);
    return { id: r.id };
  });
}
type Client = NonNullable<Parameters<typeof q>[2]>;
async function insertPage(k: Client, workspaceId: string, actor: string, siteId: string, d: Draft, position: number) {
  // site_pages.slug is unique across the installation; for website pages it is only an internal form address.
  const r = await q1<{ id: string }>(`INSERT INTO site_pages(workspace_id, site_id, path, slug, title, template, position, created_by) VALUES ($1,$2,$3,$4,$5,'site',$6,$7) ON CONFLICT (site_id, path) WHERE removed_at IS NULL DO NOTHING RETURNING id`, [workspaceId, siteId, d.path, `w-${sha256Hex(`${siteId}:${d.path}:${Date.now()}:${Math.random()}`).slice(0, 24)}`, d.title, position, actor], k);
  if (!r) throw new AppError("PATH_TAKEN", "This website already has a page at that address", 409);
  await q(`INSERT INTO site_page_versions(page_id, version, content, note, created_by) VALUES ($1,1,$2,'Created',$3)`, [r.id, JSON.stringify(d.content), actor], k);
  return r.id;
}

export const listSites = (workspaceId: string) => q<SiteRow & { pages: number; views: number }>(`SELECT s.*, (SELECT count(*)::int FROM site_pages p WHERE p.site_id=s.id AND p.removed_at IS NULL) pages, (SELECT COALESCE(sum(views),0)::int FROM site_pages p WHERE p.site_id=s.id) views FROM sites s WHERE s.workspace_id=$1 ORDER BY s.updated_at DESC`, [workspaceId]);
export async function getSite(workspaceId: string, id: string, k?: Client) {
  const site = await q1<SiteRow>(`SELECT * FROM sites WHERE workspace_id=$1 AND id=$2`, [workspaceId, id], k);
  if (!site) throw notFound("Website");
  const pages = await q<SitePageRow & { content: unknown }>(`SELECT p.*, v.content, (SELECT count(*)::int FROM site_submissions x WHERE x.page_id=p.id) submissions FROM site_pages p JOIN site_page_versions v ON v.page_id=p.id AND v.version=p.current_version WHERE p.site_id=$1 AND p.removed_at IS NULL ORDER BY p.path<>'', p.position, p.created_at`, [id], k);
  return { site: { ...site, settings: Settings.parse(site.settings) }, pages: pages.map((p) => ({ ...p, content: PageContent.parse(p.content) })) };
}
type Loaded = Awaited<ReturnType<typeof getSite>>;
const releaseOf = ({ site, pages }: Loaded): Release => ({ name: site.name, settings: site.settings, pages: pages.map((p) => ({ id: p.id, path: p.path, title: p.title, version: p.current_version, menu: p.in_menu })) });
/** Identifies exactly what would be published, so an approval cannot publish something edited afterwards. */
export const fingerprint = (l: Loaded) => { const r = releaseOf(l); return sha256Hex(JSON.stringify([r.name, r.settings.look.accent, r.settings.look.background, r.settings.look.font, r.settings.look.corners, r.settings.footer, r.settings.privacyUrl, r.pages.map((p) => [p.id, p.path, p.title, p.version, p.menu]), ...(r.settings.logo ? [r.settings.logo] : [])])); };
export async function siteRules(siteId: string) {
  const s = await q1<{ settings: SettingsT }>(`SELECT settings FROM sites WHERE id=$1`, [siteId]);
  return { privacyUrl: s?.settings.privacyUrl ?? null, paths: (await q<{ path: string }>(`SELECT path FROM site_pages WHERE site_id=$1 AND removed_at IS NULL`, [siteId])).map((p) => p.path) };
}
export async function siteProblems(workspaceId: string, l: Loaded) {
  const rules = { privacyUrl: l.site.settings.privacyUrl, paths: l.pages.map((p) => p.path) };
  const out: { pageId: string; title: string; problems: string[] }[] = [];
  for (const p of l.pages) { const problems = [...publishProblems(p.content, rules), ...(await imageProblems(workspaceId, p.content)), ...(p.path === "" && l.site.settings.logo ? await imageProblems(workspaceId, { description: null, privacyUrl: null, blocks: [], seo: { title: null, image: l.site.settings.logo, hidden: false } }) : [])]; if (problems.length) out.push({ pageId: p.id, title: p.title, problems }); }
  return out;
}
export async function liveRelease(site: Pick<SiteRow, "id" | "live_release">) {
  return site.live_release === null ? null : (await q1<{ data: Release }>(`SELECT data FROM site_releases WHERE site_id=$1 AND release=$2`, [site.id, site.live_release]))!.data;
}
/** True when the draft differs from what the public sees. */
export async function hasChanges(l: Loaded) { const live = await liveRelease(l.site); return !live || !same({ ...live, settings: Settings.parse(live.settings) }, releaseOf(l)); }
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canon(x)])) : v);
const same = (a: Release, b: Release) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export async function updateSite(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = z.object({ name: z.string().trim().min(2).max(80).optional(), settings: Settings.optional() }).strict().parse(raw);
  await getSite(workspaceId, id);
  await q(`UPDATE sites SET name=COALESCE($3,name), settings=COALESCE($4,settings), updated_at=now() WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, b.name ?? null, b.settings ? JSON.stringify(b.settings) : null]);
  await audit({ workspaceId, actor, action: "site.update", entityType: "site", entityId: id });
}
export async function addPage(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = z.object({ title: Title, path: Path }).strict().parse(raw);
  if (RESERVED.includes(b.path)) throw new AppError("PATH_RESERVED", "That address is reserved. Choose another.", 422);
  return tx(async (k) => {
    if (!(await q1(`SELECT 1 FROM sites WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, id], k))) throw notFound("Website");
    const n = (await q1<{ n: number; pos: number }>(`SELECT count(*)::int n, COALESCE(max(position),0)::int + 1 pos FROM site_pages WHERE site_id=$1 AND removed_at IS NULL`, [id], k))!;
    if (n.n >= MAX_PAGES) throw new AppError("TOO_MANY_PAGES", `A website can have up to ${MAX_PAGES} pages`, 422);
    const pageId = await insertPage(k, workspaceId, actor, id, { path: b.path, title: b.title, content: c([{ type: "hero", headline: b.title, text: null, button: null }, { type: "text", heading: null, body: "[Write this page]" }]) }, n.pos);
    await audit({ workspaceId, actor, action: "site.page_add", entityType: "site", entityId: id, metadata: { path: b.path } }, k);
    return { id: pageId };
  });
}
/** A copy of the draft at a new address. Visits, answers, releases and domains stay with the original. */
export async function duplicateSite(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = z.object({ name: z.string().trim().min(2).max(80), slug: Slug }).strict().parse(raw);
  await assertCanAddSite(workspaceId);
  const { site, pages } = await getSite(workspaceId, id);
  return tx(async (k) => {
    const r = await q1<{ id: string }>(`INSERT INTO sites(workspace_id, slug, name, settings, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING RETURNING id`, [workspaceId, b.slug, b.name, JSON.stringify(site.settings), actor], k);
    if (!r) throw new AppError("SLUG_TAKEN", "That address is taken. Choose another.", 409);
    for (const [i, p] of pages.entries()) { const pid = await insertPage(k, workspaceId, actor, r.id, p, i); if (!p.in_menu) await q(`UPDATE site_pages SET in_menu=false WHERE id=$1`, [pid], k); }
    await audit({ workspaceId, actor, action: "site.duplicate", entityType: "site", entityId: r.id, metadata: { from: id } }, k);
    return { id: r.id };
  });
}
/** Deletes an offline website with its pages, releases and form answers. Contacts made from answers stay in Customers. */
export async function deleteSite(workspaceId: string, userId: string, id: string) {
  const { site } = await getSite(workspaceId, id);
  if (site.live_release !== null) throw new AppError("STILL_LIVE", "Take the website offline first", 409);
  if (await q1(`SELECT 1 FROM site_domains WHERE site_id=$1`, [id])) throw new AppError("HAS_DOMAIN", "Remove its domains first", 409);
  await q(`DELETE FROM sites WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "site.delete", entityType: "site", entityId: id, metadata: { slug: site.slug, name: site.name } });
}
/** Order and menu visibility for every page at once. The home page always stays first. */
export async function arrange(workspaceId: string, actor: string, id: string, raw: unknown) {
  const list = z.array(z.object({ id: z.string().uuid(), menu: z.boolean() }).strict()).min(1).max(MAX_PAGES).parse(raw);
  const { pages } = await getSite(workspaceId, id);
  if (list.length !== pages.length || new Set(list.map((x) => x.id)).size !== list.length || list.some((x) => !pages.some((p) => p.id === x.id))) throw new AppError("PAGES_CHANGED", "The pages changed since you opened this. Reload and try again.", 409);
  await tx(async (k) => { for (const [i, x] of list.entries()) await q(`UPDATE site_pages SET position=$3, in_menu=$4 WHERE site_id=$1 AND id=$2`, [id, x.id, i, x.menu], k); await q(`UPDATE sites SET updated_at=now() WHERE id=$1`, [id], k); });
  await audit({ workspaceId, actor, action: "site.arrange", entityType: "site", entityId: id });
}
/** Takes a page out of the draft. The public site changes at the next publish. A published page is kept for release history. */
export async function removePage(workspaceId: string, actor: string, id: string, pageId: string) {
  const l = await getSite(workspaceId, id), p = l.pages.find((x) => x.id === pageId);
  if (!p) throw notFound("Page");
  if (p.path === "") throw new AppError("HOME_PAGE", "A website needs its home page", 409);
  const used = await q1(`SELECT 1 FROM site_releases WHERE site_id=$1 AND data->'pages' @> jsonb_build_array(jsonb_build_object('id',$2::text)) LIMIT 1`, [id, pageId]);
  await q(used ? `UPDATE site_pages SET removed_at=now() WHERE workspace_id=$1 AND site_id=$2 AND id=$3` : `DELETE FROM site_pages WHERE workspace_id=$1 AND site_id=$2 AND id=$3`, [workspaceId, id, pageId]);
  await audit({ workspaceId, actor, action: "site.page_remove", entityType: "site", entityId: id, metadata: { path: p.path } });
}

async function goLive(k: Client, workspaceId: string, userId: string, site: Pick<SiteRow, "id" | "slug">, data: Release, note: string | null) {
  const n = (await q1<{ n: number }>(`SELECT COALESCE(max(release),0)::int + 1 n FROM site_releases WHERE site_id=$1`, [site.id], k))!.n;
  await q(`INSERT INTO site_releases(site_id, release, data, note, published_by) VALUES ($1,$2,$3,$4,$5)`, [site.id, n, JSON.stringify(data), note, userId], k);
  await q(`UPDATE sites SET live_release=$2, updated_at=now() WHERE id=$1`, [site.id, n], k);
  // A running A/B test ends only when the page it tests changes.
  await q(`UPDATE page_experiments e SET status='stopped', verdict='Ended because a new version was published.', ended_at=now() FROM site_pages p, jsonb_to_recordset($2::jsonb) AS r(id uuid, version int) WHERE e.page_id=p.id AND p.site_id=$1 AND e.status='running' AND r.id=p.id AND r.version<>e.version_a`, [site.id, JSON.stringify(data.pages)], k);
  await q(`UPDATE site_pages p SET live_version=(SELECT r.version FROM jsonb_to_recordset($2::jsonb) AS r(id uuid, version int) WHERE r.id=p.id), published_by=$3, published_at=now() WHERE p.site_id=$1`, [site.id, JSON.stringify(data.pages), userId], k);
  await audit({ workspaceId, actor: `user:${userId}`, action: "site.publish", entityType: "site", entityId: site.id, metadata: { release: n, pages: data.pages.length } }, k);
  return { slug: site.slug, release: n };
}
export async function publishSite(workspaceId: string, userId: string, id: string, opts: { fingerprint?: string; note?: string } = {}) {
  return tx(async (k) => {
    await q(`SELECT 1 FROM sites WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, id], k);
    const l = await getSite(workspaceId, id, k);
    if (opts.fingerprint && opts.fingerprint !== fingerprint(l)) throw new AppError("CHANGED_SINCE", "The website changed after this was prepared. Review it and publish from Websites.", 409);
    const bad = await siteProblems(workspaceId, l);
    if (bad.length) throw new AppError("NOT_READY", bad.map((b) => `${b.title}: ${b.problems.join(", ")}`).join(". "), 422);
    return goLive(k, workspaceId, userId, l.site, releaseOf(l), opts.note?.trim().slice(0, 200) || null);
  });
}
export async function restoreRelease(workspaceId: string, userId: string, id: string, release: number) {
  return tx(async (k) => {
    await q(`SELECT 1 FROM sites WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, id], k);
    const { site } = await getSite(workspaceId, id, k);
    const r = await q1<{ data: Release }>(`SELECT data FROM site_releases WHERE site_id=$1 AND release=$2`, [id, release], k);
    if (!r) throw notFound("Release");
    return goLive(k, workspaceId, userId, site, r.data, `Restored release ${release}`);
  });
}
export async function takeOffline(workspaceId: string, userId: string, id: string) {
  await getSite(workspaceId, id);
  await tx(async (k) => {
    await q(`UPDATE sites SET live_release=NULL WHERE id=$1`, [id], k);
    await q(`UPDATE page_experiments e SET status='stopped', verdict='Stopped because the website went offline.', ended_at=now() FROM site_pages p WHERE e.page_id=p.id AND p.site_id=$1 AND e.status='running'`, [id], k);
    await q(`UPDATE site_pages SET live_version=NULL WHERE site_id=$1`, [id], k);
    await audit({ workspaceId, actor: `user:${userId}`, action: "site.offline", entityType: "site", entityId: id }, k);
  });
}
export const listReleases = (siteId: string) => q<{ release: number; note: string | null; created_at: Date; pages: number }>(`SELECT release, note, created_at, jsonb_array_length(data->'pages') pages FROM site_releases WHERE site_id=$1 ORDER BY release DESC LIMIT 20`, [siteId]);

const menuOf = (r: Release) => r.pages.filter((p) => p.menu || p.path === "").map((p) => ({ path: p.path, label: p.title }));
export type Shown = { id: string; workspaceId: string; brand: string; slug: string; title: string; name: string; path: string; settings: SettingsT; menu: { path: string; label: string }[]; content: PageContentT; look: Look };
/** The public view: only what the live release says. */
export async function publicSite(slug: string, path: string): Promise<Shown | null> {
  const s = await q1<{ workspace_id: string; brand: string; data: Release }>(`SELECT s.workspace_id, w.name brand, r.data FROM sites s JOIN site_releases r ON r.site_id=s.id AND r.release=s.live_release JOIN workspaces w ON w.id=s.workspace_id WHERE s.slug=$1 AND w.status='ACTIVE'`, [slug]);
  const p = s?.data.pages.find((x) => x.path === path);
  if (!s || !p) return null;
  const v = await q1<{ slug: string; content: unknown }>(`SELECT p.slug, v.content FROM site_pages p JOIN site_page_versions v ON v.page_id=p.id WHERE p.id=$1 AND v.version=$2`, [p.id, p.version]);
  if (!v) return null;
  const settings = Settings.parse(s.data.settings);
  return { id: p.id, workspaceId: s.workspace_id, brand: s.brand, slug: v.slug, title: p.title, name: s.data.name, path, settings, menu: menuOf(s.data), content: PageContent.parse(v.content), look: settings.look };
}
/** The draft, for people in the brand only. */
export async function previewSite(workspaceId: string, id: string, path: string): Promise<Shown | null> {
  const l = await getSite(workspaceId, id).catch(() => null), p = l?.pages.find((x) => x.path === path);
  if (!l || !p) return null;
  return { id: p.id, workspaceId, brand: l.site.name, slug: p.slug, title: p.title, name: l.site.name, path, settings: l.site.settings, menu: menuOf(releaseOf(l)), content: p.content, look: l.site.settings.look };
}
export async function sitemap(slug: string) {
  const s = await q1<{ id: string; data: Release; at: Date }>(`SELECT s.id, r.data, r.created_at at FROM sites s JOIN site_releases r ON r.site_id=s.id AND r.release=s.live_release JOIN workspaces w ON w.id=s.workspace_id WHERE s.slug=$1 AND w.status='ACTIVE'`, [slug]);
  if (!s) return null;
  // Pages the owner hid from search engines are left out.
  const hidden = new Set((await q<{ path: string }>(`SELECT p.path FROM site_pages p JOIN site_page_versions v ON v.page_id=p.id AND v.version=p.live_version WHERE p.site_id=$1 AND v.content->'seo'->>'hidden'='true'`, [s.id])).map((x) => x.path));
  return { paths: s.data.pages.map((p) => p.path).filter((p) => !hidden.has(p)), at: s.at };
}
