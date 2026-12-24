import { q } from "./db";
import { env } from "./env";

/** Which website, if any, a hostname belongs to, and what a request to it may reach. Used by the proxy. */
export type Route = { kind: "app" } | { kind: "unknown" } | { kind: "down" } | { kind: "site"; domainId: string; slug: string; redirectTo: string | null };
/** Set by the proxy for a connected domain (its website's address name), and removed from every other request. */
export const SITE_HEADER = "x-torch-site";
const TTL = 20_000, STALE = 3600_000, MAX = 2000;
const cache = new Map<string, { at: number; route: Route }>();
export const clearDomainCache = () => cache.clear();

/** Host header without port; null when it is not a plain hostname. */
export function hostOf(header: string | null): string | null {
  const h = (header ?? "").trim().toLowerCase().replace(/:\d{1,5}$/, "").replace(/\.$/, "");
  return h.length <= 253 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(h) ? h : null;
}
const hostname = (url: string) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ""; } };
/**
 * The only hostnames that may show Torch itself: its own address, the addresses its sign-in connections return to, and
 * APP_EXTRA_HOSTS. Everything else is a website's domain or nothing. A host's "public domain" variable is deliberately
 * not used: it can hold a customer's domain.
 */
export function appHosts(): Set<string> {
  const e = env();
  const s = new Set([e.APP_BASE_URL, e.LINKEDIN_REDIRECT_URI, e.YOUTUBE_REDIRECT_URI, e.GOOGLE_ADS_REDIRECT_URI, e.FACEBOOK_REDIRECT_URI, e.TIKTOK_REDIRECT_URI, e.INSTAGRAM_REDIRECT_URI].map(hostname).concat(e.APP_EXTRA_HOSTS.split(",").map((h) => h.trim().toLowerCase())));
  s.delete("");
  if (e.NODE_ENV !== "production") for (const h of ["localhost", "127.0.0.1"]) s.add(h);
  return s;
}
export const isAppHost = (header: string | null) => { const h = hostOf(header); return h !== null && appHosts().has(h); };

/** Never falls back to Torch: an unrecognised name, or a lookup that fails, is refused. */
export async function routeHost(host: string | null): Promise<Route> {
  if (!host) return { kind: "unknown" };
  if (appHosts().has(host)) return { kind: "app" };
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.route;
  let r: { id: string; slug: string; is_primary: boolean; primary_host: string | null } | undefined;
  try {
    r = (await q<{ id: string; slug: string; is_primary: boolean; primary_host: string | null }>(
      `SELECT d.id, s.slug, d.is_primary, (SELECT p.hostname FROM site_domains p WHERE p.site_id=d.site_id AND p.is_primary AND p.status='active') primary_host FROM site_domains d JOIN sites s ON s.id=d.site_id WHERE d.hostname=$1 AND d.status IN ('verified','active')`, [host]))[0];
  } catch {
    // Database trouble: keep a known website working for a while, and otherwise say "try again", never "not found".
    return hit?.route.kind === "site" && Date.now() - hit.at < STALE ? hit.route : { kind: "down" };
  }
  const route: Route = r ? { kind: "site", domainId: r.id, slug: r.slug, redirectTo: !r.is_primary && r.primary_host && r.primary_host !== host ? r.primary_host : null } : { kind: "unknown" };
  if (cache.size >= MAX) cache.clear();
  cache.set(host, { at: Date.now(), route });
  return route;
}

export type Plan = { do: "next"; site?: string } | { do: "text"; body: string } | { do: "refuse"; status: 404 | 405 | 503 } | { do: "rewrite"; path: string; site: string } | { do: "redirect"; to: string };
/** A connected domain serves its own website, that brand's live images and its own forms. Never Torch, its sign-in or its API. */
export function plan(route: Route, method: string, path: string, search = ""): Plan {
  if (route.kind === "app") return { do: "next" };
  // The certificate check is asked by a reverse proxy on the same machine, by IP address. It answers yes or no only.
  if (route.kind === "unknown") return path === "/api/public/domain-check" && method === "GET" ? { do: "next" } : { do: "refuse", status: 404 };
  if (route.kind === "down") return { do: "refuse", status: 503 };
  const read = method === "GET" || method === "HEAD";
  if (path === "/.well-known/torch-domain" && read) return { do: "text", body: route.domainId };
  if (/^\/api\/public\/image\/[0-9a-f-]{36}$/.test(path) && read) return { do: "next", site: route.slug };
  if (/^\/api\/public\/pages\/w-[0-9a-f]{24}$/.test(path) && method === "POST") return { do: "next", site: route.slug };
  if (!read) return { do: "refuse", status: 405 };
  if (route.redirectTo) return { do: "redirect", to: `https://${route.redirectTo}${path.startsWith("//") ? "/" : path}${search}` };
  if (path === "/") return { do: "rewrite", path: `/s/${route.slug}`, site: route.slug };
  if (path === "/sitemap.xml" || path === "/robots.txt" || /^\/[a-z0-9][a-z0-9-]{0,40}$/.test(path)) return { do: "rewrite", path: `/s/${route.slug}${path}`, site: route.slug };
  return { do: "refuse", status: 404 };
}

/** Says nothing about what runs here. */
export function unavailable(status: 404 | 405 | 503): Response {
  const [title, text] = status === 503 ? ["Please try again shortly", "This website cannot be shown right now."] : ["Website unavailable", "There is nothing to show at this address."];
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;text-align:center}main{padding:24px}h1{font-size:24px;margin:0 0 8px}p{margin:0;opacity:.75}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...(status === 503 ? { "retry-after": "30" } : {}) } });
}
