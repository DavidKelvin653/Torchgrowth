import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { q, q1 } from "@/lib/db";
import { addDomain, checkDomain, listDomains, makePrimary, mayHaveCertificate, normalise, recheckDomains, recordFor, removeDomain, siteBase, type Dns } from "@/domain/domains";
import { createSite } from "@/domain/sites";
import { clearDomainCache, hostOf, plan, routeHost, SITE_HEADER, type Route } from "@/lib/domain-routing";
import { config, proxy } from "@/proxy";
import { NextRequest } from "next/server";
import { resetEnvCache } from "@/lib/env";
import { pool } from "@/lib/db";
import { GET as assetsList } from "@/app/api/assets/route";
import { publicImage, savePage, submitForm } from "@/domain/pages";
import { getSite, publishSite, updateSite } from "@/domain/sites";
import { DEFAULT_LOOK } from "@/lib/site-look";
import { cookieOptions } from "@/lib/auth";
import { PageContent } from "@/domain/pages";
import { resetDb, seedImageAsset, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string, site: string, site2: string;
const pages = [{ path: "", title: "Home", content: PageContent.parse({ blocks: [{ type: "hero", headline: "Hi" }] }) }];
beforeEach(async () => {
  await resetDb(); clearDomainCache(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Brand A"); other = await seedWorkspace(owner, "Brand B");
  site = (await createSite(ws, "user:x", { name: "Brand A", slug: "brand-a", template: "business", pages })).id;
  site2 = (await createSite(other, "user:x", { name: "Brand B", slug: "brand-b", template: "business", pages })).id;
});
/** SIMULATED DNS and web server: no real lookups. */
const world = () => { const txt = new Map<string, string[]>(), web = new Map<string, string>(); let down = false; const dns: Dns = { txt: async (n) => { if (down) throw Object.assign(new Error("x"), { code: "ESERVFAIL" }); return txt.get(n) ?? []; }, probe: async (h) => (web.has(h) ? { ok: true, body: web.get(h)! } : { ok: false, reason: "It does not reach this server yet." }) }; return { txt, web, dns, outage: (v: boolean) => { down = v; } }; };
const one = async (id: string) => (await q1<{ status: string; is_primary: boolean; detail: string }>(`SELECT status, is_primary, detail FROM site_domains WHERE id=$1`, [id]))!;
const DAY = 86400_000;

describe("domain names", () => {
  it("accepts what people paste and refuses what cannot work", () => {
    expect(normalise(" https://WWW.Example.com/shop?x=1 ")).toBe("www.example.com");
    expect(normalise("münchen.de")).toBe("xn--mnchen-3ya.de");
    for (const bad of ["localhost", "127.0.0.1", "10.0.0.1:80", "example", "a b.com", "*.example.com", "shop.local", "x.internal", "[::1]", "-a.com", ""]) expect(() => normalise(bad), bad).toThrow();
    expect([hostOf("Shop.Example.com:443"), hostOf("shop.example.com."), hostOf("a/b"), hostOf(null), hostOf("[::1]:3000")]).toEqual(["shop.example.com", "shop.example.com", null, null, null]);
  });
});

describe("ownership", () => {
  it("connects only after the right record appears and the address reaches this server", async () => {
    const w = world(), { id } = await addDomain(ws, owner, site, "www.example.com");
    const [d] = await listDomains(ws, site), rec = recordFor(d!);
    expect(rec.name).toBe("_torch.www.example.com");
    expect(await routeHost("www.example.com")).toEqual({ kind: "unknown" });
    expect((await checkDomain(ws, id, w.dns)).status).toBe("pending");
    w.txt.set(rec.name, ["torch-site=wrong"]);
    expect((await checkDomain(ws, id, w.dns)).detail).toMatch(/different value/);
    expect(await mayHaveCertificate("www.example.com")).toBe(false);
    w.txt.set(rec.name, ["v=spf1 -all", rec.value]);
    expect((await checkDomain(ws, id, w.dns)).status).toBe("verified");
    expect(await mayHaveCertificate("WWW.example.com")).toBe(true);
    w.web.set("www.example.com", "someone-else");
    expect(await checkDomain(ws, id, w.dns)).toMatchObject({ status: "verified", detail: expect.stringMatching(/Another server/) });
    expect(await siteBase("brand-a")).toMatch(/\/s\/brand-a$/);
    w.web.set("www.example.com", id);
    expect((await checkDomain(ws, id, w.dns)).status).toBe("active");
    expect(await one(id)).toMatchObject({ is_primary: true });
    expect(await siteBase("brand-a")).toBe("https://www.example.com");
    expect(await routeHost("www.example.com")).toMatchObject({ kind: "site", slug: "brand-a", redirectTo: null });
    await expect(checkDomain(other, id, w.dns)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(removeDomain(other, owner, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("sends extra domains to the main one", async () => {
    const w = world(), ids: string[] = [];
    for (const h of ["www.example.com", "example.com"]) { const { id } = await addDomain(ws, owner, site, h); const d = (await listDomains(ws, site)).find((x) => x.id === id)!; w.txt.set(recordFor(d).name, [recordFor(d).value]); w.web.set(h, id); await checkDomain(ws, id, w.dns); ids.push(id); }
    expect(await routeHost("example.com")).toMatchObject({ redirectTo: "www.example.com" });
    await makePrimary(ws, owner, ids[1]!);
    expect(await routeHost("example.com")).toMatchObject({ redirectTo: null });
    expect(await routeHost("www.example.com")).toMatchObject({ redirectTo: "example.com" });
    await expect(addDomain(ws, owner, site, "EXAMPLE.com")).rejects.toMatchObject({ code: "ALREADY_ADDED" });
    const p = await addDomain(ws, owner, site, "new.example.com");
    await expect(makePrimary(ws, owner, p.id)).rejects.toMatchObject({ code: "NOT_ACTIVE" });
  });

  it("cannot be blocked or taken by someone who does not control the DNS, and follows a real change of owner", async () => {
    const w = world(), a = await addDomain(ws, owner, site, "example.com"), b = await addDomain(other, owner, site2, "example.com"); // claiming alone blocks nobody
    const rec = async (id: string) => recordFor((await q1(`SELECT hostname, token FROM site_domains WHERE id=$1`, [id]))!  as never);
    const ra = await rec(a.id), rb = await rec(b.id);
    w.txt.set(ra.name, [ra.value]); w.web.set("example.com", a.id);
    await checkDomain(ws, a.id, w.dns);
    expect((await checkDomain(other, b.id, w.dns)).status).toBe("pending");
    w.txt.set(ra.name, [ra.value, rb.value]);
    expect(await checkDomain(other, b.id, w.dns)).toMatchObject({ status: "pending", detail: expect.stringMatching(/older/) });
    expect((await one(a.id)).status).toBe("active");
    w.txt.set(ra.name, [rb.value]); // sold: only the new owner's record is left
    expect((await checkDomain(other, b.id, w.dns)).status).toBe("verified");
    expect(await one(a.id)).toMatchObject({ status: "lost", is_primary: false });
    expect(await routeHost("example.com")).toMatchObject({ slug: "brand-b" });
    expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND kind='domain_lost'`, [ws])).toHaveLength(1);
  });

  it("survives DNS outages and a missing record for a week, then lets go", async () => {
    const w = world(), { id } = await addDomain(ws, owner, site, "example.com"), r = recordFor((await listDomains(ws, site))[0]!), t0 = new Date();
    w.txt.set(r.name, [r.value]); w.web.set("example.com", id); await checkDomain(ws, id, w.dns, t0);
    w.outage(true);
    expect((await checkDomain(ws, id, w.dns, new Date(+t0 + 30 * DAY))).status).toBe("active"); // failed lookup is not "removed"
    w.outage(false); w.web.clear();
    expect((await checkDomain(ws, id, w.dns, t0)).status).toBe("active"); // short downtime
    w.txt.clear();
    expect((await recheckDomains(w.dns, new Date(+t0 + DAY))).changed).toBe(0);
    expect((await one(id)).detail).toMatch(/missing/);
    expect((await recheckDomains(w.dns, new Date(+t0 + 9 * DAY))).changed).toBe(1);
    expect((await one(id)).status).toBe("lost");
    expect(await routeHost("example.com")).toEqual({ kind: "unknown" });
  });
});

describe("what a connected domain may show", () => {
  const s: Route = { kind: "site", domainId: "d1", slug: "brand-a", redirectTo: null };
  it("serves its website, images and form, and nothing of Torch", () => {
    expect(plan(s, "GET", "/")).toEqual({ do: "rewrite", path: "/s/brand-a", site: "brand-a" });
    expect(plan(s, "GET", "/about")).toEqual({ do: "rewrite", path: "/s/brand-a/about", site: "brand-a" });
    expect(plan(s, "GET", "/.well-known/torch-domain")).toMatchObject({ body: "d1" });
    for (const p of ["/api/workspaces", "/api/auth/login", "/api/public/invite", "/api/public/pages/other-page", "/s/brand-b", "/p/x", "/invite/abc", "/preview/x", "/a/b", "/%2e%2e/login", "/About", "/manifest.webmanifest"]) for (const m of ["GET", "POST", "DELETE"]) expect(["rewrite", "next"], `${m} ${p}`).not.toContain(plan(s, m, p).do);
    for (const p of ["/_next/image", "/_next/data/x.json"]) expect(plan(s, "GET", p), p).toEqual({ do: "refuse", status: 404 });
    // "/login" is only ever this website's own page called "login", never Torch's.
    expect(plan(s, "GET", "/login")).toEqual({ do: "rewrite", path: "/s/brand-a/login", site: "brand-a" });
    expect(plan(s, "POST", `/api/public/pages/w-${"a".repeat(24)}`)).toEqual({ do: "next", site: "brand-a" });
    expect(plan(s, "POST", "/")).toMatchObject({ status: 405 });
    expect(plan({ ...s, redirectTo: "www.example.com" }, "GET", "/about", "?a=1")).toEqual({ do: "redirect", to: "https://www.example.com/about?a=1" });
    expect(plan({ ...s, redirectTo: "www.example.com" }, "GET", "//evil.com")).toEqual({ do: "redirect", to: "https://www.example.com/" });
    expect(plan({ kind: "app" }, "POST", "/api/anything")).toEqual({ do: "next" });
  });
  it("keeps only uploads, health checks and build files out of the proxy", () => {
    const m = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ["/api/assets", "/_next/static/a.js", "/api/health/live", "/api/health/ready"]) expect(m.test(p), p).toBe(false); // uploads: a proxied body is cut at 10 MB
    for (const p of ["/", "/login", "/api/workspaces", "/api/assets/x/file", "/api/assetsx", "/api/healthx", "/_next/image"]) expect(m.test(p), p).toBe(true);
  });
});

describe("requests by hostname", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); resetEnvCache(); clearDomainCache(); });
  const production = () => { vi.stubEnv("APP_BASE_URL", "https://torch.example.org"); vi.stubEnv("FACEBOOK_REDIRECT_URI", "https://old-torch.example.org/api/connections/facebook/callback"); vi.stubEnv("APP_EXTRA_HOSTS", "second.example.org"); resetEnvCache(); clearDomainCache(); };
  const visit = (host: string, path = "/login", headers: Record<string, string> = {}, method = "GET") => proxy(new NextRequest(`https://x${path}`, { method, headers: { host, ...headers } }));
  const passes = (r: Response) => r.headers.get("x-middleware-next") === "1";
  const connect = async (host: string, status = "active", primary = true, s = site, w = ws) => (await q1<{ id: string }>(`INSERT INTO site_domains(workspace_id, site_id, hostname, token, status, is_primary, verified_at) VALUES ($1,$2,$3,'t',$4,$5,now()) RETURNING id`, [w, s, host, status, primary]))!.id;

  it("shows Torch only at its own addresses; every other name gets a neutral page that reveals nothing", async () => {
    production();
    for (const h of ["torch.example.org", "TORCH.example.org:443", "old-torch.example.org", "second.example.org"]) expect(passes(await visit(h)), h).toBe(true);
    await connect("pending.example.com", "pending", false); await connect("lost.example.com", "lost", false);
    for (const h of ["unknown.example.com", "pending.example.com", "lost.example.com", "203.0.113.7", "", "a b", "torch.example.org.evil.com", "eviltorch.example.org", "torch.example.org@evil.com", "[::1]:3000", "x".repeat(300)])
      for (const p of ["/", "/login", "/crm", "/api/workspaces", "/api/auth/login", "/s/brand-a", "/manifest.webmanifest", "/sw.js", "/invite/x", "/_next/image?url=x"]) {
        const r = await visit(h, p), body = await r.text();
        expect([r.status, passes(r)], `${h} ${p}`).toEqual([404, false]);
        expect(body).toContain("Website unavailable");
        expect(body).not.toMatch(/torch|sign in|login/i);
      }
    // A forwarded name does not help an unknown host, nor a forged marker on Torch's own.
    expect((await visit("evil.example.com", "/login", { "x-forwarded-host": "torch.example.org" })).status).toBe(404);
    expect((await visit("torch.example.org", "/s/brand-a", { [SITE_HEADER]: "brand-b" })).headers.get(`x-middleware-request-${SITE_HEADER}`)).toBeNull();
  });

  it("guards uploads and signed-in endpoints by hostname too, where the proxy does not run", async () => {
    const call = (host: string) => assetsList(new NextRequest("http://x/api/assets", { headers: { host } }) as never, { params: Promise.resolve({}) } as never);
    const r = await call("evil.example.com") as Response;
    expect([r.status, r.headers.get("content-type")]).toEqual([404, "text/html; charset=utf-8"]);
  });

  it("never passes a Torch session to a website, and never sets cookies for a wider domain", async () => {
    await connect("www.example.com");
    const r = await visit("www.example.com", "/about", { cookie: "tg_session=secret; tg_x_1=B; tg_ws=1" });
    expect(r.headers.get("x-middleware-request-cookie")).toBe("tg_x_1=B");
    expect(r.headers.get("x-middleware-rewrite")).toContain("/s/brand-a/about");
    expect(cookieOptions()).not.toHaveProperty("domain");
  });

  it("answers 'try again' when the database is down, and keeps known websites up", async () => {
    await connect("www.example.com"); await visit("www.example.com");
    vi.spyOn(pool(), "query").mockRejectedValue(new Error("down") as never);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    expect((await visit("www.example.com", "/")).headers.get("x-middleware-rewrite")).toContain("/s/brand-a");
    const r = await visit("other.example.com");
    expect([r.status, r.headers.get("retry-after")]).toEqual([503, "30"]);
  });

  it("joins apex and www with a redirect that browsers do not keep for ever", async () => {
    await connect("www.example.com"); await connect("example.com", "active", false);
    const r = await visit("example.com", "/about?x=1");
    expect([r.status, r.headers.get("location"), r.headers.get("cache-control")]).toEqual([308, "https://www.example.com/about?x=1", "public, max-age=3600"]);
  });

  it("moves the main address on when it is removed or unreachable for a day", async () => {
    const w = world(), a = await connect("www.example.com"), b = await connect("example.com", "active", false);
    w.txt.set("_torch.www.example.com", ["torch-site=t"]); w.txt.set("_torch.example.com", ["torch-site=t"]); w.web.set("example.com", b);
    const t0 = new Date();
    expect((await checkDomain(ws, a, w.dns, t0)).status).toBe("active");
    await recheckDomains(w.dns, new Date(+t0 + 25 * 3600_000));
    expect([(await one(a)).status, (await one(b)).is_primary]).toEqual(["verified", true]);
    expect(await routeHost("example.com")).toMatchObject({ redirectTo: null });
    w.web.set("www.example.com", a);
    expect((await checkDomain(ws, a, w.dns)).status).toBe("active"); // recovers by itself
    await removeDomain(ws, owner, b);
    expect((await one(a)).is_primary).toBe(true);
    expect(await routeHost("example.com")).toEqual({ kind: "unknown" });
  });

  it("gives a removed domain to its next owner only with a new record", async () => {
    const w = world(), a = await addDomain(ws, owner, site, "example.com"), old = recordFor((await listDomains(ws, site))[0]!);
    w.txt.set(old.name, [old.value]); w.web.set("example.com", a.id); await checkDomain(ws, a.id, w.dns);
    await removeDomain(ws, owner, a.id);
    const b = await addDomain(other, owner, site2, "example.com");
    expect((await checkDomain(other, b.id, w.dns)).status).toBe("pending");
    expect(await routeHost("example.com")).toEqual({ kind: "unknown" });
  });

  it("keeps one brand's forms and images off another brand's domain", async () => {
    const img = await seedImageAsset(ws);
    const form = { type: "form", heading: "Write", button: "Send", thanks: "Thanks", fields: [{ key: "email", label: "Email", type: "email", required: true }] };
    const [p] = (await getSite(ws, site)).pages;
    await updateSite(ws, "user:x", site, { settings: { look: DEFAULT_LOOK, footer: null, privacyUrl: "https://example.com/privacy" } });
    await savePage(ws, "user:x", p!.id, { base: 1, content: PageContent.parse({ blocks: [{ type: "hero", headline: "Hi" }, { type: "image", assetId: img, alt: "Team" }, form] }) });
    await publishSite(ws, owner, site);
    expect([await publicImage(img), await publicImage(img, "brand-a"), await publicImage(img, "brand-b")].map(Boolean)).toEqual([true, true, false]);
    const slug = (await getSite(ws, site)).pages[0]!.slug, answers = { answers: { email: "a@example.com" } };
    await expect(submitForm(slug, answers, "brand-b")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await submitForm(slug, answers, "brand-a");
    expect(await q(`SELECT 1 FROM site_submissions`)).toHaveLength(1);
  });
});
