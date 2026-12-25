import { Resolver } from "node:dns/promises";
import net from "node:net";
import { domainToASCII } from "node:url";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { randomToken } from "@/lib/crypto";
import { appHosts, clearDomainCache } from "@/lib/domain-routing";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { safeRequest } from "@/lib/safe-http";
import { getSite } from "./sites";

/**
 * Connecting a domain takes two things Torch checks separately:
 *  1. ownership: a TXT record at _torch.<domain> with this connection's own value;
 *  2. arrival: https://<domain> reaches this server. The certificate comes from the hosting provider or reverse proxy.
 * A domain is served as soon as (1) holds. If the record later disappears for GRACE_DAYS, Torch lets the name go.
 */
export const MAX_DOMAINS = 5, GRACE_DAYS = 7, UNREACHABLE_HOURS = 24;
export type DomainRow = { id: string; workspace_id: string; site_id: string; hostname: string; token: string; status: "pending" | "verified" | "active" | "lost"; is_primary: boolean; detail: string | null; missing_since: Date | null; unreachable_since: Date | null; checked_at: Date | null; cert_expires_at: Date | null };
export type Dns = { txt(name: string): Promise<string[]>; probe(host: string): Promise<{ ok: true; body: string; certExpires?: Date | null } | { ok: false; reason: string }> };

const NO_RECORD = new Set(["ENOTFOUND", "ENODATA"]);
/** Real lookups. "No such record" is an empty list; a failed lookup throws, so an outage is never read as "removed". */
export const liveDns: Dns = {
  async txt(name) {
    const r = new Resolver({ timeout: 4000, tries: 2 });
    try { return (await r.resolveTxt(name)).map((x) => x.join("")); } catch (e) { if (NO_RECORD.has((e as { code?: string }).code ?? "")) return []; throw e; }
  },
  async probe(host) {
    try { const r = await safeRequest(`https://${host}/.well-known/torch-domain`, { timeoutMs: 8000, maxBytes: 2048 }); return r.status === 200 ? { ok: true, body: r.body.trim(), certExpires: r.certExpires } : { ok: false, reason: `It answers, but not from this Torch server (code ${r.status}).` }; }
    catch (e) { const code = e instanceof AppError ? e.code : "", m = (e as Error).message; return { ok: false, reason: /CERT|ALTNAME|SSL|TLS|SELF_SIGNED/i.test(m) ? "It has no valid certificate yet. This can take a while after you add the domain at your hosting provider." : code === "REDIRECT_REFUSED" ? "It redirects somewhere else." : code === "BLOCKED_ADDRESS" ? "It points to a private address." : "It does not reach this server yet." }; }
  },
};

/** Accepts what people paste (with https:// or a path) and returns the plain lowercase name, or explains the problem. */
export function normalise(raw: string): string {
  const typed = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  const h = domainToASCII(typed);
  const bad = (m: string): never => { throw new AppError("BAD_DOMAIN", m, 422); };
  if (!h || net.isIP(h) || !/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(h)) bad("Enter a domain such as www.example.com");
  if (/\.(local|localhost|internal|lan|home|corp|test|invalid|example|onion|arpa)$/.test(h)) bad("This kind of address cannot be used on the public internet");
  if (appHosts().has(h)) bad("This address belongs to Torch itself. Use a different domain or subdomain.");
  return h;
}
export const recordFor = (d: Pick<DomainRow, "hostname" | "token">) => ({ type: "TXT", name: `_torch.${d.hostname}`, value: `torch-site=${d.token}` });
export const target = () => env().CUSTOM_DOMAIN_TARGET || null;

export const listDomains = (workspaceId: string, siteId: string) => q<DomainRow>(`SELECT * FROM site_domains WHERE workspace_id=$1 AND site_id=$2 ORDER BY is_primary DESC, created_at`, [workspaceId, siteId]);
async function load(workspaceId: string, id: string) {
  const d = await q1<DomainRow>(`SELECT * FROM site_domains WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!d) throw notFound("Domain");
  return d;
}

export async function addDomain(workspaceId: string, userId: string, siteId: string, raw: unknown) {
  const hostname = normalise(z.string().max(300).parse(raw));
  await getSite(workspaceId, siteId);
  await (await import("./plan-limits")).assertFeature(workspaceId, "domain");
  if ((await listDomains(workspaceId, siteId)).length >= MAX_DOMAINS) throw new AppError("TOO_MANY_DOMAINS", `A website can have up to ${MAX_DOMAINS} domains`, 422);
  const r = await q1<{ id: string }>(`INSERT INTO site_domains(workspace_id, site_id, hostname, token, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (site_id, hostname) DO NOTHING RETURNING id`, [workspaceId, siteId, hostname, randomToken(18).replace(/[^A-Za-z0-9]/g, "").slice(0, 24), userId]);
  if (!r) throw new AppError("ALREADY_ADDED", "This domain is already on the list", 409);
  clearDomainCache();
  await audit({ workspaceId, actor: `user:${userId}`, action: "domain.add", entityType: "site", entityId: siteId, metadata: { hostname } });
  return { id: r.id };
}
/** When a website loses its main address, its oldest other working domain takes over, so redirects never lead nowhere. */
const promote = (siteId: string) => q(`UPDATE site_domains SET is_primary=true WHERE id=(SELECT id FROM site_domains WHERE site_id=$1 AND status='active' ORDER BY verified_at, id LIMIT 1) AND NOT EXISTS (SELECT 1 FROM site_domains WHERE site_id=$1 AND is_primary)`, [siteId]);

export async function removeDomain(workspaceId: string, userId: string, id: string) {
  const d = await load(workspaceId, id);
  await q(`DELETE FROM site_domains WHERE id=$1`, [id]);
  await promote(d.site_id);
  clearDomainCache();
  await audit({ workspaceId, actor: `user:${userId}`, action: "domain.remove", entityType: "site", entityId: d.site_id, metadata: { hostname: d.hostname } });
}
export async function makePrimary(workspaceId: string, userId: string, id: string) {
  const d = await load(workspaceId, id);
  if (d.status !== "active") throw new AppError("NOT_ACTIVE", "The domain must be working before it becomes the main address", 409);
  await tx(async (c) => { await q(`UPDATE site_domains SET is_primary=false WHERE site_id=$1`, [d.site_id], c); await q(`UPDATE site_domains SET is_primary=true WHERE id=$1`, [id], c); });
  clearDomainCache();
  await audit({ workspaceId, actor: `user:${userId}`, action: "domain.primary", entityType: "site", entityId: d.site_id, metadata: { hostname: d.hostname } });
}

export const checkDomain = async (workspaceId: string, id: string, dns: Dns = liveDns, now = new Date()) => check(await load(workspaceId, id), dns, now);

async function check(d: DomainRow, dns: Dns, now: Date): Promise<{ status: DomainRow["status"]; detail: string }> {
  const held = d.status === "verified" || d.status === "active";
  const done = async (status: DomainRow["status"], detail: string, more = "", args: unknown[] = []) => {
    await q(`UPDATE site_domains SET status=$2, detail=$3, checked_at=$4${more} WHERE id=$1`, [d.id, status, detail, now, ...args]);
    await promote(d.site_id);
    clearDomainCache();
    return { status, detail };
  };
  const rec = recordFor(d);
  let found: string[];
  try { found = await dns.txt(rec.name); } catch { return done(d.status, "The domain's records could not be read just now. Torch will try again."); }
  if (!found.includes(rec.value)) {
    if (!held) return done(d.status, found.length ? "A different value was found. Check that you copied it exactly." : "The record is not visible yet. New records can take up to a day.");
    const since = d.missing_since ?? now;
    if (+now - +since < GRACE_DAYS * 86400_000) return done(d.status, `The ownership record is missing. Put it back within ${GRACE_DAYS} days to keep this domain.`, ", missing_since=$5", [since]);
    await notify({ workspaceId: d.workspace_id, severity: "warning", kind: "domain_lost", message: `${d.hostname} was disconnected because its ownership record has been missing for ${GRACE_DAYS} days.` });
    return done("lost", "Disconnected: the ownership record was missing for too long.", ", is_primary=false, missing_since=NULL");
  }
  if (!held) {
    // The name may still be held by a site that verified it earlier, for example before the domain was sold.
    const holder = await q1<DomainRow>(`SELECT * FROM site_domains WHERE hostname=$1 AND status IN ('verified','active') AND id<>$2`, [d.hostname, d.id]);
    if (holder) {
      const theirs = recordFor(holder);
      if (found.includes(theirs.value)) return done(d.status, "Another website still uses this domain. Remove its older torch-site record first.");
      await q(`UPDATE site_domains SET status='lost', is_primary=false, detail='Another website proved that it owns this domain.' WHERE id=$1`, [holder.id]);
      await promote(holder.site_id);
      await notify({ workspaceId: holder.workspace_id, severity: "warning", kind: "domain_lost", message: `${d.hostname} was disconnected: its owner connected it to another website.` });
    }
    try { await q(`UPDATE site_domains SET status='verified', verified_at=$2, missing_since=NULL WHERE id=$1`, [d.id, now]); }
    catch (e) { if ((e as { code?: string }).code === "23505") return done("pending", "Another website just connected this domain."); throw e; }
    clearDomainCache();
    await audit({ workspaceId: d.workspace_id, actor: "system", action: "domain.verified", entityType: "site", entityId: d.site_id, metadata: { hostname: d.hostname } });
  }
  const p = await dns.probe(d.hostname);
  if (p.ok && p.body === d.id) {
    await q(`UPDATE site_domains SET cert_expires_at=COALESCE($2, cert_expires_at) WHERE id=$1`, [d.id, p.certExpires ?? null]);
    // The first working domain becomes the main address (promote).
    return done("active", "Working over https.", ", missing_since=NULL, unreachable_since=NULL");
  }
  // A working domain stays active through a short outage, so addresses do not change back and forth. After a day it steps
  // back, and another domain becomes the main address. Ownership is not affected.
  const since = d.unreachable_since ?? now, stays = d.status === "active" && +now - +since < UNREACHABLE_HOURS * 3600_000;
  return done(stays ? "active" : "verified", `Ownership confirmed. ${p.ok ? "Another server answers at this address." : p.reason}`, `, missing_since=NULL, unreachable_since=$5${stays ? "" : ", is_primary=false"}`, [d.status === "active" ? since : null]);
}

/** Hourly: new connections every hour for a week, working ones once a day, or hourly while something is wrong. */
export async function recheckDomains(dns: Dns = liveDns, now = new Date()) {
  const due = await q<DomainRow>(`SELECT * FROM site_domains WHERE (status IN ('pending','verified') AND created_at > $1::timestamptz - interval '7 days') OR (status='active' AND (missing_since IS NOT NULL OR unreachable_since IS NOT NULL)) OR (status IN ('verified','active') AND (checked_at IS NULL OR checked_at < $1::timestamptz - interval '23 hours')) ORDER BY checked_at NULLS FIRST LIMIT 100`, [now]);
  let changed = 0;
  for (const d of due) if ((await check(d, dns, now)).status !== d.status) changed++;
  return { checked: due.length, changed };
}

/** For a reverse proxy that asks before it requests a certificate (Caddy "ask"): only proven domains. */
export const mayHaveCertificate = async (raw: string) => Boolean(await q1(`SELECT 1 FROM site_domains WHERE hostname=$1 AND status IN ('verified','active')`, [raw.trim().toLowerCase()]));
/** The address search engines should prefer. */
export async function siteBase(slug: string) {
  const d = await q1<{ hostname: string }>(`SELECT d.hostname FROM site_domains d JOIN sites s ON s.id=d.site_id WHERE s.slug=$1 AND d.is_primary AND d.status='active'`, [slug]);
  return d ? `https://${d.hostname}` : `${env().APP_BASE_URL.replace(/\/$/, "")}/s/${slug}`;
}
