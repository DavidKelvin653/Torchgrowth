import { q } from "./db";
import { env } from "./env";

/** Hostname lookups for the proxy. Kept separate from the domain logic so the proxy stays small. */
export type Route = { kind: "app" } | { kind: "unknown" } | { kind: "waiting" } | { kind: "site"; domainId: string; slug: string; redirectTo: string | null };
/** Set by the proxy on requests for a connected domain, and removed from every other request. */
export const DOMAIN_HEADER = "x-torch-domain";
const TTL = 20_000, MAX = 2000;
const cache = new Map<string, { at: number; route: Route }>();
export const clearDomainCache = () => cache.clear();

/** Host header without port; null when it is not a plain hostname. */
export function hostOf(header: string | null): string | null {
  const h = (header ?? "").trim().toLowerCase().replace(/:\d{1,5}$/, "").replace(/\.$/, "");
  return /^[a-z0-9.-]{1,253}$/.test(h) ? h : null;
}
export const appHost = () => new URL(env().APP_BASE_URL).hostname.toLowerCase();

export async function routeHost(host: string | null): Promise<Route> {
  if (!host || host === appHost()) return { kind: "app" };
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.route;
  const rows = await q<{ id: string; status: string; slug: string; is_primary: boolean; primary_host: string | null }>(
    `SELECT d.id, d.status, s.slug, d.is_primary, (SELECT p.hostname FROM site_domains p WHERE p.site_id=d.site_id AND p.is_primary AND p.status='active') primary_host FROM site_domains d JOIN sites s ON s.id=d.site_id WHERE d.hostname=$1 ORDER BY d.status IN ('verified','active') DESC LIMIT 1`, [host]);
  const r = rows[0];
  const route: Route = !r ? { kind: "unknown" } : r.status !== "verified" && r.status !== "active" ? { kind: "waiting" } : { kind: "site", domainId: r.id, slug: r.slug, redirectTo: !r.is_primary && r.primary_host && r.primary_host !== host ? r.primary_host : null };
  if (cache.size >= MAX) cache.clear();
  cache.set(host, { at: Date.now(), route });
  return route;
}

export type Plan = { do: "next" } | { do: "text"; status: number; body: string } | { do: "rewrite"; path: string } | { do: "redirect"; to: string };
/**
 * What a request may reach. A connected domain serves its own website, that website's images and its form endpoint, and
 * nothing else: never the Torch app, its sign-in page or its API.
 */
export function plan(route: Route, method: string, path: string, search = ""): Plan {
  if (route.kind === "app" || route.kind === "unknown") return { do: "next" };
  if (route.kind === "waiting") return { do: "text", status: 404, body: "This address is not connected to a website yet." };
  if (path === "/.well-known/torch-domain") return { do: "text", status: 200, body: route.domainId };
  if (/^\/_next\//.test(path)) return { do: "next" };
  if (/^\/api\/public\/image\/[0-9a-f-]{36}$/.test(path) && (method === "GET" || method === "HEAD")) return { do: "next" };
  if (/^\/api\/public\/pages\/w-[0-9a-f]{24}$/.test(path) && method === "POST") return { do: "next" };
  if (method !== "GET" && method !== "HEAD") return { do: "text", status: 405, body: "Not allowed" };
  if (route.redirectTo) return { do: "redirect", to: `https://${route.redirectTo}${path.startsWith("//") ? "/" : path}${search}` };
  if (path === "/") return { do: "rewrite", path: `/s/${route.slug}` };
  if (path === "/sitemap.xml" || path === "/robots.txt" || /^\/[a-z0-9][a-z0-9-]{0,40}$/.test(path)) return { do: "rewrite", path: `/s/${route.slug}${path}` };
  return { do: "text", status: 404, body: "Page not found" };
}
