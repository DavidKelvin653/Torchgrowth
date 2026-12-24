import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { addPage, arrange, createSite, fingerprint, getSite, hasChanges, listReleases, previewSite, publicSite, publishSite, removePage, restoreRelease, siteProblems, sitemap, SITE_TEMPLATES, takeOffline, updateSite } from "@/domain/sites";
import { PageContent, publicImage, publicPage, publishPage, savePage, submitForm } from "@/domain/pages";
import { startTest } from "@/domain/page-tests";
import { decideProposal, listProposals } from "@/domain/proposals";
import { executeTool } from "@/agents/guardian";
import { BACKGROUNDS, contrast, DEFAULT_LOOK, siteVars } from "@/lib/site-look";
import { GET as imageRoute } from "@/app/api/public/image/[id]/route";
import { resetDb, seedImageAsset, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string;
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Brand A"); other = await seedWorkspace(owner, "Brand B"); });
const hero = (headline: string, href?: string) => ({ type: "hero", headline, button: href ? { label: "Go", href } : null });
const content = (...blocks: unknown[]) => PageContent.parse({ blocks });
const form = { type: "form", heading: "Write", button: "Send", thanks: "Thanks", fields: [{ key: "email", label: "Email", type: "email", required: true }] };
const make = (slug = "brand-a") => createSite(ws, "user:x", { name: "Brand A", slug, template: "business", pages: [{ path: "", title: "Home", content: content(hero("Home v1", "/contact")) }, { path: "contact", title: "Contact", content: content(form) }] });
const privacy = (id: string) => updateSite(ws, "user:x", id, { settings: { look: DEFAULT_LOOK, footer: null, privacyUrl: "https://example.com/privacy" } });
const edit = async (id: string, path: string, c: unknown) => { const p = (await getSite(ws, id)).pages.find((x) => x.path === path)!; await savePage(ws, "user:x", p.id, { base: p.current_version, content: c }); return p.id; };

describe("websites", () => {
  it("every starter builds a complete set of linked pages from real products, with nothing invented", async () => {
    await seedProduct(ws);
    for (const t of Object.keys(SITE_TEMPLATES)) {
      const { id } = await createSite(ws, "user:x", { name: "Brand A", slug: `site-${t}`, template: t });
      const l = await getSite(ws, id), bad = (await siteProblems(ws, l)).flatMap((p) => p.problems);
      expect(l.pages[0]!.path).toBe("");
      expect(bad).toContain("Replace the text in [brackets]");
      expect(bad.some((b) => b.includes("does not exist"))).toBe(false);
    }
  });

  it("publishes all pages together, keeps drafts private, and restores an earlier release exactly", async () => {
    const { id } = await make();
    await expect(publishSite(ws, owner, id)).rejects.toMatchObject({ code: "NOT_READY", message: expect.stringContaining("Contact: Add your privacy policy link") });
    expect(await publicSite("brand-a", "")).toBeNull();
    await privacy(id);
    expect(await publishSite(ws, owner, id)).toEqual({ slug: "brand-a", release: 1 });
    expect(await hasChanges(await getSite(ws, id))).toBe(false);
    const homeId = await edit(id, "", content(hero("Home v2", "/pricing")));
    await updateSite(ws, "user:x", id, { name: "New name" });
    expect(await publicSite("brand-a", "")).toMatchObject({ name: "Brand A", content: { blocks: [{ headline: "Home v1" }] } });
    expect((await previewSite(ws, id, ""))!.content.blocks[0]).toMatchObject({ headline: "Home v2" });
    expect(await previewSite(other, id, "")).toBeNull();
    await expect(publishSite(ws, owner, id)).rejects.toThrow(/\/pricing goes to a page that does not exist/);
    expect((await publicSite("brand-a", ""))!.content.blocks[0]).toMatchObject({ headline: "Home v1" }); // nothing half-published
    await expect(addPage(ws, "user:x", id, { title: "Map", path: "sitemap" })).rejects.toMatchObject({ code: "PATH_RESERVED" });
    const price = await addPage(ws, "user:x", id, { title: "Pricing", path: "pricing" });
    await expect(addPage(ws, "user:x", id, { title: "Again", path: "pricing" })).rejects.toMatchObject({ code: "PATH_TAKEN" });
    await savePage(ws, "user:x", price.id, { base: 1, content: content(hero("Prices")) });
    await publishSite(ws, owner, id);
    expect((await publicSite("brand-a", "pricing"))!.menu.map((m) => m.path)).toEqual(["", "contact", "pricing"]);
    expect((await sitemap("brand-a"))!.paths).toEqual(["", "contact", "pricing"]);
    // A removed page stays public until the next publish, and release 2 can still bring it back.
    await edit(id, "", content(hero("Home v3")));
    await removePage(ws, "user:x", id, price.id);
    await expect(removePage(ws, "user:x", id, homeId)).rejects.toMatchObject({ code: "HOME_PAGE" });
    expect(await publicSite("brand-a", "pricing")).not.toBeNull();
    await publishSite(ws, owner, id);
    expect(await publicSite("brand-a", "pricing")).toBeNull();
    await restoreRelease(ws, owner, id, 2);
    expect(await publicSite("brand-a", "pricing")).not.toBeNull();
    await restoreRelease(ws, owner, id, 1);
    expect(await publicSite("brand-a", "")).toMatchObject({ name: "Brand A", content: { blocks: [{ headline: "Home v1" }] } });
    expect(await publicSite("brand-a", "pricing")).toBeNull();
    expect((await listReleases(id)).map((r) => r.release)).toEqual([5, 4, 3, 2, 1]); // history is only added to
    expect((await getSite(ws, id)).pages[0]!.content.blocks[0]).toMatchObject({ headline: "Home v3" }); // draft untouched
    await takeOffline(ws, owner, id);
    expect(await publicSite("brand-a", "")).toBeNull();
    expect(await sitemap("brand-a")).toBeNull();
  });

  it("keeps order and menu, separates brands, and routes page actions through the website", async () => {
    const { id } = await make();
    await addPage(ws, "user:x", id, { title: "About", path: "about" });
    let l = await getSite(ws, id);
    const by = (p: string) => l.pages.find((x) => x.path === p)!.id;
    await arrange(ws, "user:x", id, [{ id: by("about"), menu: true }, { id: by("contact"), menu: false }, { id: by(""), menu: true }]);
    l = await getSite(ws, id);
    expect(l.pages.map((p) => [p.path, p.in_menu])).toEqual([["", true], ["about", true], ["contact", false]]);
    await expect(arrange(ws, "user:x", id, [{ id: by(""), menu: true }])).rejects.toMatchObject({ code: "PAGES_CHANGED" });
    await expect(getSite(other, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(publishSite(other, owner, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(publishPage(ws, owner, by(""), 1)).rejects.toMatchObject({ code: "PUBLISH_THE_SITE" });
    await expect(createSite(other, "user:x", { name: "Copy", slug: "brand-a", template: "business" })).rejects.toMatchObject({ code: "SLUG_TAKEN" });
    expect(() => content(hero("x", "/a/b"))).toThrow(/https/);
    expect(() => content(hero("x", "//evil.example"))).toThrow();
  });

  it("collects form answers, and ends an A/B test only when its page changes", async () => {
    const { id } = await make(); await privacy(id); await publishSite(ws, owner, id);
    const contact = await edit(id, "contact", content({ ...form, heading: "Shorter" }));
    await startTest(ws, owner, contact, { versionB: 2, hypothesis: "Shorter is better", minVisitors: 100 });
    const p = (await publicSite("brand-a", "contact"))!;
    await submitForm(p.slug, { answers: { email: "a@example.com" } });
    expect((await getSite(ws, id)).pages.find((x) => x.path === "contact")!.submissions).toBe(1);
    expect(await publicPage(p.slug)).toMatchObject({ site: "brand-a", path: "contact" });
    await restoreRelease(ws, owner, id, 1);
    expect(await q1(`SELECT status FROM page_experiments`)).toEqual({ status: "running" });
    await publishSite(ws, owner, id);
    expect(await q1(`SELECT status FROM page_experiments`)).toEqual({ status: "stopped" });
  });

  it("shows a library image to the public only while a live page uses it and its rights are confirmed", async () => {
    const img = await seedImageAsset(ws), foreign = await seedImageAsset(other);
    const block = (assetId: string) => ({ type: "image", assetId, alt: "The team" });
    const { id } = await make(); await privacy(id);
    await edit(id, "", content(hero("Home"), block(foreign)));
    await expect(publishSite(ws, owner, id)).rejects.toThrow(/image is missing/);
    await edit(id, "", content(hero("Home"), block(img)));
    expect(await publicImage(img)).toBeNull(); // draft
    await q(`UPDATE assets SET rights_confirmed=false WHERE id=$1`, [img]);
    await expect(publishSite(ws, owner, id)).rejects.toThrow(/right to use/);
    await q(`UPDATE assets SET rights_confirmed=true WHERE id=$1`, [img]);
    await publishSite(ws, owner, id);
    const res = await imageRoute(new Request("http://x"), { params: Promise.resolve({ id: img }) });
    expect([res.status, res.headers.get("content-type")]).toEqual([200, "image/webp"]);
    await takeOffline(ws, owner, id);
    expect((await imageRoute(new Request("http://x"), { params: Promise.resolve({ id: img }) })).status).toBe(404);
  });

  it("publishes an agent's website only as reviewed", async () => {
    const pages = [{ path: "", title: "Home", content: content(hero("Plan your money", "/about")) }, { path: "about", title: "About", content: content({ type: "text", heading: "Who we are", body: "We write practical guides." }) }];
    expect((await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "scout" }, "draft_website", { name: "X", pages, why: "Because" })).status).toBe("denied");
    for (const name of ["Money One", "Money Two"]) expect((await executeTool({ workspaceId: ws, tz: "UTC", userId: owner, agent: "creative" }, "draft_website", { name, pages, why: "Visitors have nowhere to go" })).status).toBe("ok");
    const [a, b] = await listProposals(ws);
    const site = (p: typeof a) => (p!.action as { siteId: string }).siteId;
    await updateSite(ws, "user:x", site(a), { name: "Edited later" });
    await expect(decideProposal(ws, owner, { id: a!.id, decision: "approve" })).rejects.toMatchObject({ code: "CHANGED_SINCE" });
    expect(await decideProposal(ws, owner, { id: b!.id, decision: "approve" })).toMatchObject({ status: "executed", href: expect.stringMatching(/^\/s\/money-/) });
    expect((await getSite(ws, site(a))).site.live_release).toBeNull();
    expect(fingerprint(await getSite(ws, site(b)))).toHaveLength(64);
  });
});

it("keeps public text and buttons readable for any brand colour", () => {
  for (const accent of ["#ffff00", "#ffffff", "#000000", "#ff6a27", "#3ddc84", "#1f4e8c", "#808080"]) for (const background of ["white", "warm", "cool", "dark"] as const) {
    const v = siteVars({ ...DEFAULT_LOOK, accent, background }) as Record<string, string>, bg = BACKGROUNDS[background];
    expect(contrast(v["--s-on"]!, v["--s-accent"]!), `${accent} button on ${background}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v["--s-accent"]!, bg)).toBeGreaterThanOrEqual(3);
    for (const k of ["--s-soft", "--s-accent-text", "--s-error", "--s-fg"]) expect(contrast(v[k]!, bg), `${k} ${accent} ${background}`).toBeGreaterThanOrEqual(4.5);
  }
});
