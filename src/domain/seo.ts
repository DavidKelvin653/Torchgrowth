import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { checkEndpoint, safeRequest } from "@/lib/safe-http";

/**
 * Torch SEO (specialists S3). Audits only websites the owner registered and confirmed as theirs, through the
 * hardened HTTP client (public HTTPS only, size and time limits). Keyword data comes only from the owner's Google
 * Search Console export (CSV) or their own entries: Torch has no search-volume database and never invents one.
 */
export async function addSite(workspaceId: string, actor: string, raw: unknown) {
  const i = z.object({ url: z.string().url().max(300), confirmedOwner: z.literal(true, { message: "Confirm that you own or manage this website" }) }).strict().parse(raw);
  const u = checkEndpoint(i.url);
  const r = await q1<{ id: string }>(`INSERT INTO seo_sites(workspace_id, base_url, confirmed_owner) VALUES ($1,$2,true) ON CONFLICT (workspace_id, base_url) DO UPDATE SET confirmed_owner=true RETURNING id`, [workspaceId, u.origin]);
  await audit({ workspaceId, actor, action: "seo.site_add", entityType: "seo_site", entityId: r!.id, metadata: { host: u.host } });
  return { id: r!.id, baseUrl: u.origin };
}
export const listSites = (workspaceId: string) => q<{ id: string; base_url: string; last_score: number | null; last_at: Date | null }>(
  `SELECT s.id, s.base_url, (SELECT score FROM seo_audits a WHERE a.site_id=s.id ORDER BY created_at DESC LIMIT 1) last_score, (SELECT created_at FROM seo_audits a WHERE a.site_id=s.id ORDER BY created_at DESC LIMIT 1) last_at FROM seo_sites s WHERE s.workspace_id=$1 ORDER BY s.created_at`, [workspaceId]);

type Check = { id: string; ok: boolean; severity: "high" | "medium" | "low"; finding: string; fix: string };
const attr = (tag: string, name: string) => new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? null;
const metaTag = (html: string, key: string, by = "name") => { for (const m of html.matchAll(/<meta\b[^>]*>/gi)) if ((attr(m[0], by) ?? "").toLowerCase() === key) return attr(m[0], "content"); return null; };

/** Pure HTML checks (exported for tests). */
export function checkHtml(html: string, url: string, status: number, ms: number, bytes: number): Check[] {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  const desc = metaTag(html, "description") ?? "";
  const robots = (metaTag(html, "robots") ?? "").toLowerCase();
  const canonical = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).find((t) => (attr(t, "rel") ?? "").toLowerCase() === "canonical");
  const h1 = (html.match(/<h1\b/gi) ?? []).length;
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const noAlt = imgs.filter((t) => attr(t, "alt") === null).length;
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const host = new URL(url).host;
  const links = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)].map((m) => m[1]!);
  const internal = links.filter((l) => l.startsWith("/") || l.includes(host)).length;
  const c = (id: string, ok: boolean, severity: Check["severity"], finding: string, fix: string): Check => ({ id, ok, severity, finding, fix });
  return [
    c("status", status === 200, "high", `HTTP ${status}`, "The page must answer 200 OK."),
    c("https", url.startsWith("https://"), "high", url.startsWith("https://") ? "Served over HTTPS" : "Not HTTPS", "Serve every page over HTTPS."),
    c("indexable", !robots.includes("noindex"), "high", robots.includes("noindex") ? "Page has a noindex robots tag" : "Indexable", "Remove `noindex` if this page should appear in search."),
    c("title", title.length >= 15 && title.length <= 60, "high", title ? `Title is ${title.length} characters: "${title.slice(0, 70)}"` : "No <title>", "Write a unique title of 15–60 characters with the main topic first."),
    c("description", desc.length >= 70 && desc.length <= 160, "medium", desc ? `Meta description is ${desc.length} characters` : "No meta description", "Add a 70–160 character description that matches the page and invites the click."),
    c("h1", h1 === 1, "medium", `${h1} <h1> heading(s)`, "Use exactly one <h1> that states the page topic."),
    c("canonical", Boolean(canonical), "low", canonical ? "Canonical link present" : "No canonical link", "Add <link rel=\"canonical\"> to avoid duplicate-URL issues."),
    c("viewport", Boolean(metaTag(html, "viewport")), "medium", metaTag(html, "viewport") ? "Mobile viewport set" : "No viewport meta tag", "Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">."),
    c("lang", /<html\b[^>]*\blang\s*=/i.test(html), "low", /<html\b[^>]*\blang\s*=/i.test(html) ? "Language declared" : "No lang attribute on <html>", "Declare the page language, e.g. <html lang=\"en\">."),
    c("alt", noAlt === 0, "medium", `${noAlt} of ${imgs.length} images without alt text`, "Describe each meaningful image in its alt attribute."),
    c("og", Boolean(metaTag(html, "og:title", "property")) && Boolean(metaTag(html, "og:description", "property")), "low", metaTag(html, "og:title", "property") ? "Open Graph tags present" : "Missing Open Graph title/description", "Add og:title, og:description and og:image for good link previews."),
    c("structured", /application\/ld\+json/i.test(html), "low", /application\/ld\+json/i.test(html) ? "Structured data present" : "No structured data (JSON-LD)", "Add schema.org JSON-LD (e.g. Product, Organization, Article)."),
    c("content", words >= 300, "medium", `${words} words of visible text`, "Pages that should rank usually need 300+ words of genuinely useful content."),
    c("links", internal >= 3, "low", `${internal} internal links`, "Link to related pages on your site so search engines and people can find them."),
    c("speed", ms <= 1500, "medium", `Answered in ${ms} ms (server response, not full page load)`, "Aim for a server response under 1.5 s (caching, CDN, lighter pages)."),
    c("size", bytes <= 1_500_000, "low", `${Math.round(bytes / 1024)} KB of HTML`, "Keep the HTML document lean; move large inline scripts and styles out."),
  ];
}
const WEIGHT = { high: 15, medium: 8, low: 4 };

export async function auditPage(workspaceId: string, actor: string, siteId: string, path = "/") {
  const site = await q1<{ id: string; base_url: string; confirmed_owner: boolean }>(`SELECT id, base_url, confirmed_owner FROM seo_sites WHERE workspace_id=$1 AND id=$2`, [workspaceId, siteId]);
  if (!site || !site.confirmed_owner) throw notFound("Registered website");
  const url = new URL(path.startsWith("http") ? path : path, site.base_url);
  if (url.origin !== site.base_url) throw new AppError("OTHER_SITE", "Audit only pages of the registered website", 422);
  const t0 = Date.now();
  const r = await safeRequest(url.toString(), { timeoutMs: 15000, maxBytes: 2 * 1024 * 1024, headers: { accept: "text/html" } });
  const ms = Date.now() - t0;
  const checks = checkHtml(r.body, url.toString(), r.status, ms, Buffer.byteLength(r.body));
  for (const [id, file] of [["robots", "/robots.txt"], ["sitemap", "/sitemap.xml"]] as const) {
    const s = await safeRequest(new URL(file, site.base_url).toString(), { timeoutMs: 8000, maxBytes: 512 * 1024 }).then((x) => x.status).catch(() => 0);
    checks.push({ id, ok: s === 200, severity: "low", finding: `${file}: ${s ? `HTTP ${s}` : "unreachable"}`, fix: id === "robots" ? "Publish /robots.txt (and point it to your sitemap)." : "Publish /sitemap.xml listing your important pages and submit it in Search Console." });
  }
  const score = Math.max(0, 100 - checks.filter((c) => !c.ok).reduce((n, c) => n + WEIGHT[c.severity], 0));
  const a = await q1<{ id: string }>(`INSERT INTO seo_audits(workspace_id, site_id, url, score, checks) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [workspaceId, site.id, url.toString(), score, JSON.stringify(checks)]);
  await audit({ workspaceId, actor, action: "seo.audit", entityType: "seo_site", entityId: site.id, metadata: { url: url.pathname, score } });
  return { id: a!.id, url: url.toString(), score, issues: checks.filter((c) => !c.ok), passed: checks.filter((c) => c.ok).map((c) => c.id) };
}

/** Parses a Google Search Console "Queries" export (CSV). Header names are matched loosely (Top queries/Query, Clicks, Impressions, CTR, Position). */
export function parseSearchConsoleCsv(csv: string) {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new AppError("CSV_EMPTY", "The file has no rows", 422);
  const split = (l: string) => { const out: string[] = []; let cur = "", qd = false; for (const ch of l) { if (ch === '"') qd = !qd; else if (ch === "," && !qd) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); };
  const head = split(lines[0]!).map((h) => h.toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iq = col("top queries", "query"), ic = col("clicks"), ii = col("impressions"), ir = col("ctr"), ip = col("position");
  if (iq < 0 || ic < 0 || ii < 0) throw new AppError("CSV_FORMAT", "Expected Search Console columns: Top queries, Clicks, Impressions, CTR, Position", 422);
  const num = (s: string | undefined) => Number(String(s ?? "").replace(/[%\s,]/g, "")) || 0;
  return lines.slice(1, 5001).map(split).filter((r) => r[iq]).map((r) => ({ keyword: r[iq]!.slice(0, 120), clicks: Math.round(num(r[ic])), impressions: Math.round(num(r[ii])), ctr: ir >= 0 ? num(r[ir]) / (String(r[ir]).includes("%") ? 100 : 1) : null, position: ip >= 0 ? num(r[ip]) : null }));
}

export async function importSearchConsole(workspaceId: string, actor: string, csv: string, periodEnd: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) throw new AppError("BAD_DATE", "Give the last day of the exported period", 422);
  const rows = parseSearchConsoleCsv(csv);
  for (const r of rows) {
    const k = await q1<{ id: string }>(`INSERT INTO seo_keywords(workspace_id, keyword) VALUES ($1,$2) ON CONFLICT (workspace_id, keyword) DO UPDATE SET keyword=EXCLUDED.keyword RETURNING id`, [workspaceId, r.keyword.toLowerCase()]);
    await q(`INSERT INTO seo_keyword_snapshots(keyword_id, period_end, clicks, impressions, ctr, position, source) VALUES ($1,$2,$3,$4,$5,$6,'search_console_csv')
             ON CONFLICT (keyword_id, period_end) DO UPDATE SET clicks=EXCLUDED.clicks, impressions=EXCLUDED.impressions, ctr=EXCLUDED.ctr, position=EXCLUDED.position`, [k!.id, periodEnd, r.clicks, r.impressions, r.ctr, r.position]);
  }
  await audit({ workspaceId, actor, action: "seo.search_console_import", entityType: "workspace", entityId: workspaceId, metadata: { rows: rows.length, periodEnd } });
  return { rows: rows.length };
}

/** Latest period per keyword, change vs the previous import, and opportunities computed from those real numbers. */
export async function keywordReport(workspaceId: string, limit = 100) {
  const rows = await q<{ keyword: string; tracked: boolean; clicks: number; impressions: number; ctr: string | null; position: string | null; prev_position: string | null; period_end: string }>(
    `SELECT k.keyword, k.tracked, s.clicks, s.impressions, s.ctr::text, s.position::text, p.position::text prev_position, to_char(s.period_end,'YYYY-MM-DD') period_end
       FROM seo_keywords k JOIN LATERAL (SELECT * FROM seo_keyword_snapshots WHERE keyword_id=k.id ORDER BY period_end DESC LIMIT 1) s ON true
       LEFT JOIN LATERAL (SELECT position FROM seo_keyword_snapshots WHERE keyword_id=k.id AND period_end < s.period_end ORDER BY period_end DESC LIMIT 1) p ON true
      WHERE k.workspace_id=$1 ORDER BY s.impressions DESC LIMIT $2`, [workspaceId, limit]);
  const list = rows.map((r) => ({ keyword: r.keyword, tracked: r.tracked, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr === null ? null : Number(r.ctr), position: r.position === null ? null : Number(r.position), change: r.position && r.prev_position ? Math.round((Number(r.prev_position) - Number(r.position)) * 10) / 10 : null, period: r.period_end }));
  return {
    keywords: list,
    strikingDistance: list.filter((k) => k.position !== null && k.position >= 8 && k.position <= 20 && k.impressions >= 50).slice(0, 15),
    lowCtrTop: list.filter((k) => k.position !== null && k.position <= 5 && k.ctr !== null && k.ctr < 0.02 && k.impressions >= 100).slice(0, 15),
    source: list.length ? "Google Search Console export imported by the owner" : "No data imported yet",
  };
}

export async function addSeoTask(workspaceId: string, actor: string, raw: unknown) {
  const i = z.object({ url: z.string().url().max(500).nullable().default(null), issue: z.string().trim().min(3).max(300), recommendation: z.string().trim().min(3).max(1000), priority: z.enum(["low", "normal", "high"]).default("normal") }).strict().parse(raw);
  const r = await q1<{ id: string }>(`INSERT INTO seo_tasks(workspace_id, url, issue, recommendation, priority, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [workspaceId, i.url, i.issue, i.recommendation, i.priority, actor]);
  return { id: r!.id };
}
export const listSeoTasks = (workspaceId: string, status = "open") => q<{ id: string; url: string | null; issue: string; recommendation: string; priority: string; status: string; created_by: string; created_at: Date }>(
  `SELECT id, url, issue, recommendation, priority, status, created_by, created_at FROM seo_tasks WHERE workspace_id=$1 AND status=$2 ORDER BY array_position(ARRAY['high','normal','low'], priority), created_at DESC LIMIT 100`, [workspaceId, status]);
export async function setSeoTask(workspaceId: string, id: string, status: "open" | "done" | "dismissed") {
  if (!(await q1(`UPDATE seo_tasks SET status=$3 WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id, status]))) throw notFound("Task");
}
