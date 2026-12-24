import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { addDomain, checkDomain, listDomains, makePrimary, mayHaveCertificate, normalise, recheckDomains, recordFor, removeDomain, siteBase, type Dns } from "@/domain/domains";
import { createSite } from "@/domain/sites";
import { clearDomainCache, hostOf, plan, routeHost, type Route } from "@/lib/domain-routing";
import { config } from "@/proxy";
import { PageContent } from "@/domain/pages";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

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
    expect(await routeHost("www.example.com")).toEqual({ kind: "waiting" });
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
    expect(await routeHost("example.com")).toEqual({ kind: "waiting" });
  });
});

describe("what a connected domain may show", () => {
  const s: Route = { kind: "site", domainId: "d1", slug: "brand-a", redirectTo: null };
  it("serves its website, images and form, and nothing of Torch", () => {
    expect(plan(s, "GET", "/")).toEqual({ do: "rewrite", path: "/s/brand-a" });
    expect(plan(s, "GET", "/about")).toEqual({ do: "rewrite", path: "/s/brand-a/about" });
    expect(plan(s, "GET", "/.well-known/torch-domain")).toMatchObject({ body: "d1" });
    for (const p of ["/api/workspaces", "/api/auth/login", "/api/public/invite", "/api/public/pages/other-page", "/s/brand-b", "/p/x", "/invite/abc", "/preview/x", "/a/b", "/%2e%2e/login", "/About", "/manifest.webmanifest"]) for (const m of ["GET", "POST", "DELETE"]) expect(["rewrite", "next"], `${m} ${p}`).not.toContain(plan(s, m, p).do);
    // "/login" is only ever this website's own page called "login", never Torch's.
    expect(plan(s, "GET", "/login")).toEqual({ do: "rewrite", path: "/s/brand-a/login" });
    expect(plan(s, "POST", `/api/public/pages/w-${"a".repeat(24)}`)).toEqual({ do: "next" });
    expect(plan(s, "POST", "/")).toMatchObject({ status: 405 });
    expect(plan({ ...s, redirectTo: "www.example.com" }, "GET", "/about", "?a=1")).toEqual({ do: "redirect", to: "https://www.example.com/about?a=1" });
    expect(plan({ ...s, redirectTo: "www.example.com" }, "GET", "//evil.com")).toEqual({ do: "redirect", to: "https://www.example.com/" });
    expect(plan({ kind: "app" }, "POST", "/api/anything")).toEqual({ do: "next" });
  });
  it("keeps large uploads out of the proxy, which would cut them off", () => {
    const m = new RegExp(`^${config.matcher[0]}$`);
    expect([m.test("/api/assets"), m.test("/api/assets/x/file"), m.test("/_next/static/a.js")]).toEqual([false, false, false]);
    expect([m.test("/"), m.test("/about"), m.test("/api/workspaces")]).toEqual([true, true, true]);
  });
});
