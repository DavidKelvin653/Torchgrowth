import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { logInteraction, recordConsent, upsertContact } from "./customers";

/**
 * Page builder. A page is structured blocks (never HTML or scripts), so generated content cannot inject code. Every save
 * is an immutable version; only a version the owner publishes is public. Agents can create and edit drafts only.
 */
const s = (max: number, min = 1) => z.string().trim().min(min).max(max);
const Field = z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/), label: s(120), type: z.enum(["text", "email", "phone", "long", "choice", "rating"]), required: z.boolean().default(false), options: z.array(s(80)).max(10).default([]) }).strict()
  .refine((x) => x.type !== "choice" || x.options.length >= 2, "Choice questions need at least two options");
/** A form on this page, a page of the same website ("/about"), or an https address. */
const Href = z.union([z.literal("#form"), z.string().regex(/^\/([a-z0-9][a-z0-9-]{0,40})?$/), z.string().url().max(500).refine((u) => u.startsWith("https://"))], { error: "Use #form, a page such as /about, or an address that starts with https://" });
export const Block = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hero"), headline: s(120), text: s(400).nullable().default(null), button: z.object({ label: s(40), href: Href }).strict().nullable().default(null) }).strict(),
  z.object({ type: z.literal("points"), heading: s(120).nullable().default(null), items: z.array(z.object({ title: s(80), text: s(240).nullable().default(null), href: Href.nullable().optional() }).strict()).min(1).max(8) }).strict(),
  z.object({ type: z.literal("image"), assetId: z.string().uuid(), alt: s(200), caption: s(200).nullable().default(null) }).strict(),
  z.object({ type: z.literal("quote"), text: s(500), by: s(120) }).strict(),
  z.object({ type: z.literal("text"), heading: s(120).nullable().default(null), body: s(3000) }).strict(),
  z.object({ type: z.literal("event"), when: s(120), where: s(200), host: s(120).nullable().default(null) }).strict(),
  z.object({ type: z.literal("price"), label: s(80), price: s(40), note: s(200).nullable().default(null) }).strict(),
  z.object({ type: z.literal("faq"), items: z.array(z.object({ q: s(200), a: s(800) }).strict()).min(1).max(12) }).strict(),
  /** Shows the brand's products as they are now, so prices never go stale. An empty list means every active product. */
  z.object({ type: z.literal("products"), heading: s(120).nullable().default(null), productIds: z.array(z.string().uuid()).max(12).default([]), button: s(40).default("Buy") }).strict(),
  z.object({ type: z.literal("whatsapp"), heading: s(120).nullable().default(null), number: z.string().regex(/^\+[1-9][0-9]{6,14}$/, "Use the full number with country code, such as +2348012345678"), label: s(40), message: s(300) }).strict(),
  z.object({ type: z.literal("form"), heading: s(120), fields: z.array(Field).min(1).max(12), button: s(40), thanks: s(300), marketing: z.boolean().default(false) }).strict(),
]);
export const PageContent = z.object({ description: s(200).nullable().default(null), privacyUrl: z.string().url().max(300).refine((u) => u.startsWith("https://"), "Use an https:// address").nullable().default(null), seo: z.object({ title: s(70).nullable().default(null), image: z.string().uuid().nullable().default(null), hidden: z.boolean().default(false) }).strict().optional(), blocks: z.array(Block).min(1).max(15) }).strict()
  .refine((c) => c.blocks.filter((b) => b.type === "form").length <= 1, "Use one form per page")
  .refine((c) => c.blocks.every((b) => b.type !== "form" || new Set(b.fields.map((f) => f.key)).size === b.fields.length), "Form field keys must be different");
export type PageContentT = z.infer<typeof PageContent>;
export type CatalogueItem = { id: string; name: string; about: string; price: string | null; image: string | null; url: string | null };
/** Products for the catalogue sections of a page: only active ones, with links the owner confirmed and images they may use. */
export async function catalogue(workspaceId: string, content: PageContentT): Promise<CatalogueItem[]> {
  const blocks = content.blocks.filter((b) => b.type === "products");
  if (!blocks.length) return [];
  const all = blocks.some((b) => !b.productIds.length), ids = blocks.flatMap((b) => b.productIds);
  return (await q<{ id: string; name: string; about: string; price: string | null; currency: string | null; image: string | null; url: string | null }>(`SELECT p.id, p.name, p.approved_description about, p.price::text, p.currency, a.id image, CASE WHEN p.url_confirmed_at IS NOT NULL AND p.purchase_url LIKE 'https://%' THEN p.purchase_url END url
      FROM products p LEFT JOIN assets a ON a.id=p.cover_asset_id AND a.workspace_id=p.workspace_id AND a.deleted_at IS NULL AND a.validation_status='VALID' AND a.rights_confirmed AND a.kind LIKE '%image%' WHERE p.workspace_id=$1 AND p.status='ACTIVE' AND ($2 OR p.id=ANY($3::uuid[])) ORDER BY p.created_at LIMIT 24`, [workspaceId, all, ids]))
    .map((p) => ({ id: p.id, name: p.name, about: p.about.slice(0, 240), price: p.price && p.currency ? `${p.currency} ${Number(p.price).toLocaleString("en-GB")}` : null, image: p.image, url: p.url }));
}
/** Opens WhatsApp with a message that names the page, so the brand can see where the customer came from. */
export const waLink = (b: { number: string; message: string }, page: string) => `https://wa.me/${b.number.slice(1)}?text=${encodeURIComponent(`${b.message} (from: ${page})`)}`;
export type FormBlock = Extract<z.infer<typeof Block>, { type: "form" }>;

const email = { key: "email", label: "Email", type: "email" as const, required: true, options: [] }, name = { key: "name", label: "Name", type: "text" as const, required: false, options: [] };
/** Starters use bracketed placeholders, and a page containing one cannot be published. */
export const PAGE_TEMPLATES: Record<string, { label: string; content: PageContentT }> = {
  landing: { label: "Landing page", content: { description: null, privacyUrl: null, blocks: [{ type: "hero", headline: "[The result your customer wants]", text: "[Who it is for and how it helps]", button: { label: "Get started", href: "#form" } }, { type: "points", heading: null, items: [{ title: "[Benefit one]", text: null }, { title: "[Benefit two]", text: null }, { title: "[Benefit three]", text: null }] }, { type: "form", heading: "Get in touch", fields: [name, email], button: "Send", thanks: "Thank you. We will reply by email.", marketing: true }] } },
  product: { label: "Product page", content: { description: null, privacyUrl: null, blocks: [{ type: "hero", headline: "[Product name]", text: "[What it does]", button: null }, { type: "price", label: "[Product name]", price: "[Price]", note: null }, { type: "faq", items: [{ q: "[Common question]", a: "[Clear answer]" }] }] } },
  event: { label: "Event registration", content: { description: null, privacyUrl: null, blocks: [{ type: "hero", headline: "[Event name]", text: "[What people will learn]", button: { label: "Register", href: "#form" } }, { type: "event", when: "[Date, time and time zone]", where: "[Place or online]", host: null }, { type: "form", heading: "Register", fields: [{ ...name, required: true }, email], button: "Register", thanks: "You are registered.", marketing: true }] } },
  survey: { label: "Survey", content: { description: null, privacyUrl: null, blocks: [{ type: "hero", headline: "[Survey title]", text: "[Why you are asking and how long it takes]", button: null }, { type: "form", heading: "Your answers", fields: [{ key: "rating", label: "How satisfied are you?", type: "rating", required: true, options: [] }, { key: "improve", label: "What should we improve?", type: "long", required: false, options: [] }], button: "Send answers", thanks: "Thank you for your answers.", marketing: false }] } },
  leads: { label: "Lead capture", content: { description: null, privacyUrl: null, blocks: [{ type: "hero", headline: "[What people get]", text: null, button: null }, { type: "form", heading: "Send it to me", fields: [email], button: "Send it", thanks: "Thank you. We have your request.", marketing: true }] } },
};

const Slug = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,60}$/, "Address: 3–61 letters, numbers or dashes");
export type PageRow = { id: string; workspace_id: string; slug: string; title: string; template: string; current_version: number; live_version: number | null; site_id: string | null; path: string | null; in_menu: boolean; position: number; published_at: Date | null; views: number; created_by: string; updated_at: Date };

export async function createPage(workspaceId: string, actor: string, raw: unknown) {
  const b = z.object({ title: s(120, 2), slug: Slug, template: z.enum(Object.keys(PAGE_TEMPLATES) as [string, ...string[]]), content: PageContent.optional() }).strict().parse(raw);
  const content = b.content ?? PAGE_TEMPLATES[b.template]!.content;
  return tx(async (c) => {
    const r = await q1<{ id: string }>(`INSERT INTO site_pages(workspace_id, slug, title, template, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING RETURNING id`, [workspaceId, b.slug, b.title, b.template, actor], c);
    if (!r) throw new AppError("SLUG_TAKEN", "That address is taken. Choose another.", 409);
    await q(`INSERT INTO site_page_versions(page_id, version, content, note, created_by) VALUES ($1,1,$2,'Created',$3)`, [r.id, JSON.stringify(content), actor], c);
    await audit({ workspaceId, actor, action: "page.create", entityType: "page", entityId: r.id, metadata: { slug: b.slug } }, c);
    return { id: r.id, version: 1 };
  });
}

export const listPages = (workspaceId: string) => q<PageRow & { submissions: number }>(`SELECT p.*, (SELECT count(*)::int FROM site_submissions x WHERE x.page_id=p.id) submissions FROM site_pages p WHERE workspace_id=$1 AND site_id IS NULL ORDER BY updated_at DESC LIMIT 200`, [workspaceId]);
export async function getPage(workspaceId: string, id: string) {
  const p = await q1<PageRow>(`SELECT * FROM site_pages WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!p) throw notFound("Page");
  const versions = await q<{ version: number; content: PageContentT; note: string | null; created_by: string; created_at: Date }>(`SELECT version, content, note, created_by, created_at FROM site_page_versions WHERE page_id=$1 ORDER BY version DESC LIMIT 50`, [id]);
  return { page: p, versions, content: PageContent.parse(versions.find((v) => v.version === p.current_version)!.content) };
}

/** Saves a new version. `base` is the version being edited, so two editors never overwrite each other silently. */
export async function savePage(workspaceId: string, actor: string, id: string, raw: unknown) {
  const b = z.object({ base: z.number().int().min(1), title: s(120, 2).optional(), content: PageContent, note: z.string().trim().max(200).optional() }).strict().parse(raw);
  return tx(async (c) => {
    const p = await q1<{ current_version: number }>(`SELECT current_version FROM site_pages WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, id], c);
    if (!p) throw notFound("Page");
    if (p.current_version !== b.base) throw new AppError("VERSION_CONFLICT", "This page changed since you opened it. Reload to see the latest version.", 409);
    const v = p.current_version + 1;
    await q(`INSERT INTO site_page_versions(page_id, version, content, note, created_by) VALUES ($1,$2,$3,$4,$5)`, [id, v, JSON.stringify(b.content), b.note ?? null, actor], c);
    await q(`UPDATE site_pages SET current_version=$2, title=COALESCE($3,title), updated_at=now() WHERE id=$1`, [id, v, b.title ?? null], c);
    await audit({ workspaceId, actor, action: "page.save", entityType: "page", entityId: id, metadata: { version: v } }, c);
    return { version: v };
  });
}
export async function restoreVersion(workspaceId: string, actor: string, id: string, version: number) {
  const { page, versions } = await getPage(workspaceId, id);
  const v = versions.find((x) => x.version === version);
  if (!v) throw notFound("Version");
  return savePage(workspaceId, actor, id, { base: page.current_version, content: v.content, note: `Restored version ${version}` });
}

export const linksOf = (c: PageContentT) => c.blocks.flatMap((b) => (b.type === "hero" && b.button ? [b.button.href] : b.type === "points" ? b.items.flatMap((i) => (i.href ? [i.href] : [])) : []));
export const imagesOf = (c: PageContentT) => [...c.blocks.flatMap((b) => (b.type === "image" ? [b.assetId] : [])), ...(c.seo?.image ? [c.seo.image] : [])];
/** `site` is given for a page of a website: its privacy link and the paths that exist. */
export function publishProblems(c: PageContentT, site?: { privacyUrl: string | null; paths: string[] }): string[] {
  const out: string[] = [];
  const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
  if (strings(c).some((t) => /\[[^\]]{2,}\]/.test(t))) out.push("Replace the text in [brackets]");
  const form = c.blocks.find((b): b is FormBlock => b.type === "form");
  if (form && !c.privacyUrl && !site?.privacyUrl) out.push("Add your privacy policy link: this page collects personal data");
  if (form?.marketing && !form.fields.some((f) => f.type === "email")) out.push("Marketing consent needs an email field");
  const links = linksOf(c);
  if (links.includes("#form") && !form) out.push("The button points to a form, but there is none");
  for (const l of new Set(links.filter((x) => x.startsWith("/")))) if (!site) out.push(`"${l}" is a website link, but this is a single page`); else if (!site.paths.includes(l.slice(1))) out.push(`The link ${l} goes to a page that does not exist`);
  return out;
}

/** Only images from this brand's library whose rights the owner confirmed may become public. */
export async function imageProblems(workspaceId: string, c: PageContentT): Promise<string[]> {
  const ids = [...new Set(imagesOf(c))];
  if (!ids.length) return [];
  const ok = await q<{ id: string }>(`SELECT id FROM assets WHERE workspace_id=$1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL AND validation_status='VALID' AND rights_confirmed AND kind LIKE '%image%'`, [workspaceId, ids]);
  return ok.length === ids.length ? [] : ["An image is missing, or you have not confirmed the right to use it (Library)"];
}
/** A library image is public only while a live page (or a running A/B test) shows it: as an image, share image, product cover or logo. */
/** On a connected domain, `site` limits it to that website's brand. */
export const publicImage = (assetId: string, site: string | null = null) => q1<{ storage_key: string; workspace_id: string }>(
  `SELECT a.storage_key, a.workspace_id FROM assets a WHERE a.id=$1 AND a.deleted_at IS NULL AND a.validation_status='VALID' AND a.rights_confirmed AND a.kind LIKE '%image%' AND (EXISTS (
     SELECT 1 FROM sites s JOIN site_releases r ON r.site_id=s.id AND r.release=s.live_release WHERE s.workspace_id=a.workspace_id AND r.data->'settings'->>'logo'=$1::text) OR EXISTS (
     SELECT 1 FROM site_pages p JOIN site_page_versions v ON v.page_id=p.id LEFT JOIN page_experiments e ON e.page_id=p.id AND e.status='running'
      WHERE p.workspace_id=a.workspace_id AND (v.version=p.live_version OR v.version IN (e.version_a, e.version_b)) AND p.live_version IS NOT NULL AND (v.content->'blocks' @> jsonb_build_array(jsonb_build_object('type','image','assetId',$1::text)) OR v.content->'seo'->>'image'=$1::text
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v.content->'blocks') b JOIN products d ON d.workspace_id=a.workspace_id AND d.status='ACTIVE' AND d.cover_asset_id=a.id WHERE b->>'type'='products' AND (jsonb_array_length(COALESCE(b->'productIds','[]'))=0 OR b->'productIds' ? d.id::text)))))
     AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM sites s WHERE s.slug=$2 AND s.workspace_id=a.workspace_id))`, [assetId, site]);

export async function publishPage(workspaceId: string, userId: string, id: string, version: number) {
  const { page, versions } = await getPage(workspaceId, id);
  if (page.site_id) throw new AppError("PUBLISH_THE_SITE", "This page belongs to a website. Publish the website instead.", 409);
  const v = versions.find((x) => x.version === version);
  if (!v) throw notFound("Version");
  const bad = [...publishProblems(PageContent.parse(v.content)), ...(await imageProblems(workspaceId, PageContent.parse(v.content)))];
  if (bad.length) throw new AppError("NOT_READY", bad.join(". "), 422);
  const r = await q1<{ slug: string }>(`UPDATE site_pages SET live_version=$3, published_by=$4, published_at=now(), updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING slug`, [workspaceId, id, version, userId]);
  await q(`UPDATE page_experiments SET status='stopped', verdict='Ended because a new version was published.', ended_at=now() WHERE page_id=$1 AND status='running'`, [id]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "page.publish", entityType: "page", entityId: id, metadata: { version } });
  return { slug: r!.slug, version };
}
export async function unpublishPage(workspaceId: string, userId: string, id: string) {
  if ((await getPage(workspaceId, id)).page.site_id) throw new AppError("PUBLISH_THE_SITE", "This page belongs to a website. Remove it there, then publish.", 409);
  const r = await q1(`UPDATE site_pages SET live_version=NULL, updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]);
  if (!r) throw notFound("Page");
  await audit({ workspaceId, actor: `user:${userId}`, action: "page.unpublish", entityType: "page", entityId: id });
}

export async function publicPage(slug: string) {
  const r = await q1<{ id: string; workspace_id: string; title: string; version: number; brand: string; site: string | null; path: string | null; content: unknown }>(
    `SELECT p.id, p.workspace_id, p.title, (SELECT slug FROM sites WHERE id=p.site_id) site, p.path, v.version, w.name brand, v.content FROM site_pages p JOIN site_page_versions v ON v.page_id=p.id AND v.version=p.live_version JOIN workspaces w ON w.id=p.workspace_id WHERE p.slug=$1 AND w.status='ACTIVE'`, [slug]);
  return r ? { ...r, content: PageContent.parse(r.content) } : null;
}

/**
 * A public form submission. The sender is anonymous, so it never changes an existing customer's details and never
 * lifts an earlier unsubscribe. Marketing consent is a separate, unticked box with its wording stored as evidence.
 */
/** On a connected domain, `site` limits it to that website's own forms. */
export async function submitForm(slug: string, raw: unknown, site: string | null = null) {
  const b = z.object({ answers: z.record(z.string().max(30), z.union([z.string().max(3000), z.number()])), marketing: z.boolean().default(false), website: z.string().max(0).default(""), test: z.object({ id: z.string().uuid(), arm: z.enum(["A", "B"]) }).strict().nullable().default(null) }).strict().parse(raw);
  const live = await publicPage(slug);
  if (site !== null && live?.site !== site) throw notFound("Form");
  // In an A/B test the visitor answers the form of the version they were shown.
  const t = live && b.test ? await q1<{ version: number; content: unknown }>(`SELECT v.version, v.content FROM page_experiments e JOIN site_page_versions v ON v.page_id=e.page_id AND v.version=CASE $3 WHEN 'A' THEN e.version_a ELSE e.version_b END WHERE e.id=$1 AND e.page_id=$2 AND e.status='running'`, [b.test.id, live.id, b.test.arm]) : null;
  const p = live && t ? { ...live, version: t.version, content: PageContent.parse(t.content) } : live;
  const form = p?.content.blocks.find((x): x is FormBlock => x.type === "form");
  if (!p || !form) throw notFound("Form");
  const clean: Record<string, string | number> = {};
  for (const f of form.fields) {
    const v = b.answers[f.key];
    const text = typeof v === "string" ? v.trim() : v;
    if (text === undefined || text === "") { if (f.required) throw new AppError("REQUIRED", `${f.label} is required`, 422); continue; }
    if (f.type === "email" && !z.string().email().max(254).safeParse(text).success) throw new AppError("BAD_EMAIL", "Enter a valid email address", 422);
    if (f.type === "phone" && !/^\+[1-9][0-9]{6,14}$/.test(String(text).replace(/[\s()-]/g, ""))) throw new AppError("BAD_PHONE", "Enter the phone number with its country code, e.g. +2348012345678", 422);
    if (f.type === "choice" && !f.options.includes(String(text))) throw new AppError("BAD_CHOICE", `Choose an option for ${f.label}`, 422);
    if (f.type === "rating" && !(Number.isInteger(Number(text)) && Number(text) >= 1 && Number(text) <= 5)) throw new AppError("BAD_RATING", `Rate ${f.label} from 1 to 5`, 422);
    clean[f.key] = f.type === "rating" ? Number(text) : String(text).slice(0, f.type === "long" ? 3000 : 300);
  }
  const by = (t: string) => { const f = form.fields.find((x) => x.type === t); return f && clean[f.key] !== undefined ? String(clean[f.key]) : null; };
  const mail = by("email")?.toLowerCase() ?? null, phone = by("phone")?.replace(/[\s()-]/g, "") ?? null;
  const consent = form.marketing && b.marketing && Boolean(mail);
  await tx(async (c) => {
    let contactId: string | null = null;
    if (mail || phone) {
      const known = await q1<{ id: string }>(`SELECT id FROM contacts WHERE workspace_id=$1 AND ((email IS NOT NULL AND email=$2) OR (phone IS NOT NULL AND phone=$3)) ORDER BY created_at LIMIT 1`, [p.workspace_id, mail, phone], c);
      contactId = known?.id ?? (await upsertContact(p.workspace_id, "public:page", { email: mail, phone, name: typeof clean.name === "string" ? clean.name.slice(0, 120) : null }, "signup", c)).contact.id;
      const optedOut = consent && ((await q1(`SELECT 1 FROM suppressions WHERE workspace_id=$1 AND channel='email' AND address=$2`, [p.workspace_id, mail], c)) || (await q1<{ status: string }>(`SELECT status FROM consents WHERE contact_id=$1 AND channel='email' AND purpose='marketing' ORDER BY recorded_at DESC LIMIT 1`, [contactId], c))?.status === "withdrawn");
      const own = consent && !optedOut && (await q1<{ email: string | null }>(`SELECT email FROM contacts WHERE id=$1`, [contactId], c))?.email === mail;
      if (own) await recordConsent(p.workspace_id, "public:page", contactId, { channel: "email", purpose: "marketing", status: "granted", source: "page form", evidence: `Ticked "${consentText(p.brand)}" on ${new URL(env().APP_BASE_URL).origin}${p.site ? `/s/${p.site}/${p.path}` : `/p/${slug}`} (version ${p.version}). Address not verified by email.` }, c);
      await logInteraction(p.workspace_id, contactId, "signup", `Sent the form on "${p.title}"`, { refType: "page", refId: p.id }, c);
    }
    await q(`INSERT INTO site_submissions(workspace_id, page_id, contact_id, answers, marketing_consent, experiment_id, arm) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [p.workspace_id, p.id, contactId, JSON.stringify(clean), consent, t ? b.test!.id : null, t ? b.test!.arm : null], c);
  });
  return { ok: true as const, thanks: form.thanks };
}
export const consentText = (brand: string) => `${brand} may email me news and offers. I can unsubscribe at any time.`;
export const submissions = (workspaceId: string, pageId: string) => q<{ id: string; answers: Record<string, string | number>; marketing_consent: boolean; arm: string | null; created_at: Date }>(`SELECT id, answers, marketing_consent, arm, created_at FROM site_submissions WHERE workspace_id=$1 AND page_id=$2 ORDER BY created_at DESC LIMIT 200`, [workspaceId, pageId]);
