import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { addSite, auditPage, checkHtml, importSearchConsole, keywordReport, parseSearchConsoleCsv } from "@/domain/seo";
import { accrueReferralCommissions, applyAffiliate, decideAffiliate, draftPromotion, recordCart, recordOrder, saveProgram, setCommission, storePerformance } from "@/domain/commerce";
import { recordConsent, upsertContact } from "@/domain/customers";
import { recordConversion } from "@/domain/conversions";
import { reviewTemplate, saveSequence, saveTemplate, setSequenceStatus, setupChannel, channelAction } from "@/messaging/core";
import { executeTool } from "@/agents/guardian";
import { AGENTS, AGENT_KEYS, CORE_AGENTS, routeMessage } from "@/agents/registry";
import { TOOLS } from "@/agents/tools";
import { compareCapabilities } from "@/agents/connect";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let server: http.Server, base = "";
const PAGE = `<!doctype html><html lang="en"><head><title>Money Mechanics: cash flow guide for small businesses</title><meta name="viewport" content="width=device-width"></head><body><h1>Cash flow</h1><img src="a.png"><p>${"word ".repeat(120)}</p></body></html>`;
beforeAll(async () => {
  process.env.AGENT_CONNECT_ALLOW_LOCAL = "1"; resetEnvCache();
  server = http.createServer((req, res) => { if (req.url === "/robots.txt") { res.end("User-agent: *"); return; } if (req.url === "/sitemap.xml") { res.statusCode = 404; res.end(); return; } res.setHeader("content-type", "text/html"); res.end(PAGE); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); delete process.env.AGENT_CONNECT_ALLOW_LOCAL; resetEnvCache(); });

let owner: string, ws: string, other: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner, "Brand A");
  other = await seedWorkspace(owner, "Brand B");
});

describe("SEO", () => {
  it("audits only confirmed sites with real checks and imports Search Console data without inventing numbers", async () => {
    const checks = checkHtml(PAGE, "https://x.example/", 200, 300, PAGE.length);
    const failed = checks.filter((c) => !c.ok).map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(["description", "canonical", "alt", "og", "structured", "content"]));
    expect(failed).not.toContain("title");
    await expect(addSite(ws, "user:x", { url: base, confirmedOwner: false })).rejects.toThrow();
    const site = await addSite(ws, "user:x", { url: base, confirmedOwner: true });
    const a = await auditPage(ws, "user:x", site.id, "/");
    expect(a.score).toBeLessThan(100);
    expect(a.issues.map((i) => i.id)).toEqual(expect.arrayContaining(["https", "sitemap", "description"]));
    await expect(auditPage(ws, "user:x", site.id, "https://evil.example/")).rejects.toMatchObject({ code: "OTHER_SITE" });
    await expect(auditPage(other, "user:x", site.id, "/")).rejects.toMatchObject({ code: "NOT_FOUND" });
    const csv = `Top queries,Clicks,Impressions,CTR,Position\ncash flow guide,12,800,1.5%,9.4\n"budget, template",40,1500,2.67%,3.1\nmoney book,1,20,5%,30`;
    const row = parseSearchConsoleCsv(csv)[1]!;
    expect(row).toMatchObject({ keyword: "budget, template", clicks: 40, impressions: 1500, position: 3.1 });
    expect(row.ctr).toBeCloseTo(0.0267, 6);
    await importSearchConsole(ws, "user:x", csv, "2026-11-30");
    await importSearchConsole(ws, "user:x", csv.replace("9.4", "7.9"), "2026-12-31");
    const r = await keywordReport(ws);
    expect(r.keywords.find((k) => k.keyword === "cash flow guide")).toMatchObject({ position: 7.9, change: 1.5 });
    expect(r.strikingDistance.map((k) => k.keyword)).toEqual([]); // 7.9 is no longer page 2
    expect(r.lowCtrTop.map((k) => k.keyword)).toEqual([]);
    await expect(importSearchConsole(ws, "user:x", "a,b\n1,2", "2026-12-31")).rejects.toMatchObject({ code: "CSV_FORMAT" });
  });
});

describe("Commerce and Affiliate", () => {
  it("records orders once as customers and conversions, tracks promotions, carts and partner commissions", async () => {
    await saveProgram(ws, "user:x", { slug: "brand-a-partners", terms: "Earn 10% of each sale you refer. Disclose the commission. No spam.", defaultKind: "percent", defaultRate: 10, published: true });
    await expect(applyAffiliate("brand-a-partners", { name: "Tolu", email: "tolu@example.com", acceptTerms: false })).rejects.toThrow();
    await applyAffiliate("brand-a-partners", { name: "Tolu", email: "tolu@example.com", acceptTerms: true });
    const aff = (await q1<{ id: string; code: string; status: string }>(`SELECT id, code, status FROM affiliates`))!;
    expect(aff.status).toBe("pending");
    const d = await decideAffiliate(ws, "user:x", aff.id, "active", "https://shop.example.com/book");
    expect(d.link?.shortUrl).toMatch(/\/r\//);
    await expect(draftPromotion(ws, "user:x", { code: "BIG", description: "Too much", kind: "percent", value: 95, startsAt: "2026-12-01T00:00:00Z", endsAt: "2026-12-31T00:00:00Z" })).rejects.toMatchObject({ code: "BAD_VALUE" });
    await draftPromotion(ws, "user:x", { code: "LAUNCH10", description: "10% off at launch", kind: "percent", value: 10, startsAt: "2026-12-01T00:00:00Z", endsAt: "2027-01-31T00:00:00Z" });

    const order = { externalRef: "1001", email: "buyer@example.com", name: "Buyer", total: 200, currency: "USD", items: [{ name: "Book", quantity: 2, unitPrice: 100 }], promoCode: "launch10", affiliateCode: aff.code.toLowerCase(), occurredAt: new Date().toISOString() };
    expect((await recordOrder(ws, "webhook:commerce", order, "webhook")).created).toBe(true);
    expect((await recordOrder(ws, "webhook:commerce", order, "webhook")).created).toBe(false);
    const buyer = (await q1<{ id: string; lifecycle: string }>(`SELECT id, lifecycle FROM contacts WHERE email='buyer@example.com'`))!;
    expect(buyer.lifecycle).toBe("customer");
    expect(await q1(`SELECT 1 FROM conversions WHERE external_ref='order:1001' AND event_type='purchase' AND revenue=200`)).toBeTruthy();
    const com = (await q1<{ id: string; amount: string; status: string }>(`SELECT id, amount::text, status FROM commissions`))!;
    expect(com).toMatchObject({ amount: "20.00", status: "pending" });
    const perf = await storePerformance(ws);
    expect(perf.currencies).toEqual([{ currency: "USD", orders: 1, revenue: 200, averageOrder: 200, refunds: 0, refunded: 0 }]);
    expect(perf.promotions[0]).toMatchObject({ code: "LAUNCH10", orders: 1 });
    expect(perf.topProducts[0]).toMatchObject({ name: "Book", qty: 2 });
    // Paid commission then refund: kept with a note, not silently reversed.
    await setCommission(ws, "user:x", com.id, "approved");
    await setCommission(ws, "user:x", com.id, "paid");
    await recordOrder(ws, "webhook:commerce", { ...order, status: "refunded" }, "webhook");
    expect((await q1<{ status: string; note: string }>(`SELECT status, note FROM commissions WHERE id=$1`, [com.id]))).toMatchObject({ status: "paid", note: /refunded after payout/ });
    // Referral-link conversion accrues a commission.
    await recordConversion(ws, { occurredAt: new Date(), revenue: 50, currency: "USD", linkCode: d.link!.shortUrl.split("/r/")[1]!, externalRef: "web-77", source: "webhook" }, "webhook");
    expect(await accrueReferralCommissions(ws)).toBe(1);
    expect(await accrueReferralCommissions(ws)).toBe(0);

    // Abandoned cart: only consented people enter the recovery sequence.
    await setupChannel(ws, owner, { channel: "email", displayName: "MM", fromEmail: "hello@mm.example", postalAddress: "12 Marina Road, Lagos" });
    await channelAction(ws, owner, "email", "verify"); await channelAction(ws, owner, "email", "ready");
    const t = await saveTemplate(ws, "user:x", { channel: "email", name: "cart_reminder", category: "marketing", subject: "You left something", body: "Hi {{first_name|there}}, your cart is saved." });
    await reviewTemplate(ws, owner, t.id);
    const seq = await saveSequence(ws, "user:x", { channel: "email", name: "Cart", trigger: "cart_abandoned", steps: [{ delayHours: 1, templateId: t.id }] });
    await setSequenceStatus(ws, owner, seq.id, "active");
    expect(await recordCart(ws, "webhook:commerce", { externalRef: "c1", event: "abandoned", email: "noconsent@example.com", value: 30, currency: "USD", at: new Date().toISOString() })).toEqual({ enrolled: 0 });
    const { contact } = await upsertContact(ws, "user:x", { email: "fan@example.com" }, "owner");
    await recordConsent(ws, "user:x", contact.id, { channel: "email", purpose: "marketing", status: "granted", source: "checkout box", evidence: "Ticked 'email me offers' at checkout" });
    expect(await recordCart(ws, "webhook:commerce", { externalRef: "c2", event: "abandoned", email: "fan@example.com", value: 30, currency: "USD", at: new Date().toISOString() })).toEqual({ enrolled: 1 });
    expect((await storePerformance(other)).currencies).toEqual([]);
  });

  it("agents: activation and partner decisions need approval; data is masked", async () => {
    const p = await draftPromotion(ws, "user:x", { code: "SPRING", description: "Spring offer", kind: "free_shipping", startsAt: "2026-12-01T00:00:00Z", endsAt: "2027-01-31T00:00:00Z" });
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "commerce" };
    expect((await executeTool(ctx, "commerce_activate_promotion", { promotionId: p.id })).status).toBe("needs_approval");
    await recordOrder(ws, "x", { externalRef: "9", email: "secret.buyer@example.com", total: 5, currency: "USD", occurredAt: new Date().toISOString() }, "owner_entered");
    const orders = JSON.stringify(await executeTool(ctx, "commerce_recent_orders", {}));
    expect(orders).not.toContain("secret.buyer@example.com");
    expect((await executeTool({ ...ctx, agent: "affiliate" }, "commerce_draft_promotion", { code: "NOPE", description: "x y z", kind: "free_shipping", startsAt: "2026-12-01T00:00:00Z", endsAt: "2027-01-31T00:00:00Z" })).status).toBe("denied");
    expect((await executeTool({ ...ctx, agent: "seo" }, "seo_keyword_report", {})).status).toBe("ok");
  });
});

describe("specialists collaborate without duplicating capabilities", () => {
  it("every action tool belongs to exactly one agent, roles do not overlap, and routing reaches each specialist", () => {
    const shared = new Set(["consult_agent", "remember_fact", "create_post_draft", "suggest_dna", "submit_proposal", "tell_owner"]); // create_post_draft: Creative drafts, Publisher schedules (existing split); suggest_dna and submit_proposal, tell_owner hand work or news to the owner, so every agent has them
    const owners = new Map<string, string[]>();
    for (const k of AGENT_KEYS) for (const t of AGENTS[k].tools) { const def = TOOLS[t]; if (!def || def.permission === "read" || shared.has(t)) continue; owners.set(t, [...(owners.get(t) ?? []), k]); }
    const specialistTools = [...owners.entries()].filter(([, o]) => o.some((k) => !(CORE_AGENTS as readonly string[]).includes(k)));
    expect(specialistTools.length).toBeGreaterThan(20);
    for (const [tool, o] of specialistTools) expect(o, `${tool} owned by ${o.join(", ")}`).toHaveLength(1);
    // Each specialist's declared role is not redundant with the other agents (same inspector the external agents face).
    for (const k of AGENT_KEYS.filter((x) => !(CORE_AGENTS as readonly string[]).includes(x))) {
      const [r] = compareCapabilities([{ id: k, title: AGENTS[k].role, description: "", keywords: AGENTS[k].keywords }], [], k);
      expect(r!.classification, `${k} vs ${r!.closest}`).not.toBe("redundant");
    }
    expect(routeMessage("Run a website audit for SEO").agent).toBe("seo");
    expect(routeMessage("Which coupon worked best in my online store?").agent).toBe("commerce");
    expect(routeMessage("Review my affiliate commissions").agent).toBe("affiliate");
    expect(routeMessage("Draft a newsletter email").agent).toBe("mail");
    expect(routeMessage("Send a WhatsApp update").agent).toBe("whatsapp");
    expect(routeMessage("A customer wants a refund on their ticket").agent).toBe("support");
    expect(routeMessage("I need to book a workshop in order to learn").agent).not.toBe("commerce");
  });
});
