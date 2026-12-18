import { beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { createTrackedLink, recordConversion, resolveClick } from "@/domain/conversions";
import { addCost, campaignIntelligence, weights } from "@/domain/attribution";
import { executeTool } from "@/agents/guardian";
import { POST as webhook } from "@/app/api/webhooks/conversions/route";
import { resetDb, seedConnection, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, conn: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  conn = await seedConnection(ws, { provider: "linkedin" });
});
async function campaign(name: string) {
  return (await q1<{ id: string; ref: string }>(`INSERT INTO campaigns(workspace_id, connection_id, name, weekdays, local_time, timezone, starts_on) VALUES ($1,$2,$3,'{1}','09:00','UTC', current_date) RETURNING id, ref`, [ws, conn, name]))!;
}
const H = 3600_000;

describe("attribution models", () => {
  it("weights sum to one and follow each model", () => {
    const t0 = new Date("2026-01-01T00:00:00Z"), t1 = new Date("2026-01-08T00:00:00Z"), conv = new Date("2026-01-15T00:00:00Z");
    expect(weights("last_touch", [t0, t1], conv)).toEqual([0, 1]);
    expect(weights("first_touch", [t0, t1], conv)).toEqual([1, 0]);
    expect(weights("linear", [t0, t1], conv)).toEqual([0.5, 0.5]);
    const td = weights("time_decay", [t0, t1], conv); // 14 vs 7 days before: 0.25 vs 0.5 → 1/3, 2/3
    expect(td[0]).toBeCloseTo(1 / 3, 6);
    expect(td[1]).toBeCloseTo(2 / 3, 6);
    expect(weights("linear", [t0], conv)).toEqual([1]);
    expect(weights("linear", [], conv)).toEqual([]);
  });
});

describe("click ids and campaign identifiers", () => {
  it("appends a click id only when enabled and only for humans; conversions reported with it are click-verified", async () => {
    const c = await campaign("Spring");
    const plain = await createTrackedLink(ws, owner, { destinationUrl: "https://shop.example.com/book", campaignId: c.id });
    expect(await resolveClick(plain.code, null, "Mozilla/5.0 (iPhone)")).toBe("https://shop.example.com/book");
    const tagged = await createTrackedLink(ws, owner, { destinationUrl: "https://shop.example.com/book?x=1", campaignId: c.id, appendClickId: true });
    expect(await resolveClick(tagged.code, null, "LinkedInBot/1.0")).toBe("https://shop.example.com/book?x=1");
    const dest = new URL((await resolveClick(tagged.code, null, "Mozilla/5.0 (iPhone)"))!);
    expect(dest.searchParams.get("x")).toBe("1");
    expect(dest.searchParams.get("tg_campaign")).toBe(c.ref);
    const clickId = dest.searchParams.get("tg_click")!;
    expect(clickId).toMatch(/^[A-Za-z0-9_-]{8,}$/);
    const r = await recordConversion(ws, { occurredAt: new Date(), clickId, eventType: "registration", source: "webhook" }, "webhook");
    expect(r.attributionBasis).toBe("click_id");
    expect(await q1(`SELECT 1 FROM conversions WHERE id=$1 AND campaign_id=$2 AND event_type='registration'`, [r.id, c.id])).toBeTruthy();
    await expect(recordConversion(ws, { occurredAt: new Date(), clickId: "nope-nope-nope", source: "webhook" }, "webhook")).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Another brand cannot claim this click.
    const other = await seedWorkspace(owner, "Other");
    await expect(recordConversion(other, { occurredAt: new Date(), clickId, source: "webhook" }, "webhook")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("signed webhook accepts event types, campaign identifiers and journeys; rejects touches after the conversion", async () => {
    process.env.CONVERSION_WEBHOOK_SECRET = "test-secret-abcdefghijklmnop";
    resetEnvCache();
    const c = await campaign("Webinar");
    const a = await createTrackedLink(ws, owner, { destinationUrl: "https://shop.example.com/a", campaignId: c.id });
    const send = async (body: Record<string, unknown>) => {
      const raw = JSON.stringify({ workspaceId: ws, occurredAt: new Date().toISOString(), ...body });
      return webhook(new Request("http://x/api/webhooks/conversions", { method: "POST", headers: { "x-torch-signature": `sha256=${createHmac("sha256", "test-secret-abcdefghijklmnop").update(raw).digest("hex")}` }, body: raw }) as never);
    };
    const ok = await send({ ref: "o1", event: "subscription", amount: 10, currency: "USD", campaign: c.ref });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, attributionBasis: "none" });
    expect((await send({ ref: "o2", linkCode: a.code, touches: [{ linkCode: a.code, at: new Date(Date.now() + 3 * H).toISOString() }] })).status).toBe(422);
    expect((await send({ ref: "o3", event: "refund" })).status).toBe(422);
    const ci = await campaignIntelligence(ws);
    const g = ci.groups.find((x) => x.id === c.id)!;
    expect(g.funnel.events.subscription).toEqual({ verified: 1, credited: 1 });
    expect(g.revenue.verified).toEqual({ USD: 10 });
    expect(ci.totals.basis.campaign_reported).toBe(1);
    delete process.env.CONVERSION_WEBHOOK_SECRET;
    resetEnvCache();
  });
});

describe("campaign intelligence", () => {
  it("separates verified from model-estimated credit across campaigns, computes costs and ROAS, and reports missing data as null", async () => {
    const teaser = await campaign("Teaser");
    const sale = await campaign("Sale");
    const lt = await createTrackedLink(ws, owner, { destinationUrl: "https://shop.example.com/t", campaignId: teaser.id });
    const ls = await createTrackedLink(ws, owner, { destinationUrl: "https://shop.example.com/s", campaignId: sale.id });
    await resolveClick(ls.code, null, "Mozilla/5.0");
    await resolveClick(ls.code, null, "Mozilla/5.0");
    await resolveClick(ls.code, null, "Googlebot");
    const now = Date.now();
    // Journey: teaser 14 days before, sale 7 days before (converting link).
    await recordConversion(ws, { occurredAt: new Date(now - H), revenue: 90, currency: "USD", linkCode: ls.code, externalRef: "j1", eventType: "purchase", source: "webhook",
      touches: [{ linkCode: lt.code, at: new Date(now - H - 7 * 24 * H) }] }, "webhook");
    await recordConversion(ws, { occurredAt: new Date(now - 2 * H), revenue: 30, currency: "USD", linkCode: ls.code, externalRef: "j2", source: "owner_entered" }, "user:x");
    await recordConversion(ws, { occurredAt: new Date(now - 2 * H), externalRef: "j3", eventType: "registration", source: "owner_entered" }, "user:x");
    await addCost(ws, "user:x", { campaignId: sale.id, kind: "ad_spend", amount: 40, currency: "USD", incurredOn: new Date().toISOString().slice(0, 10) });
    await expect(addCost(ws, "user:x", { campaignId: sale.id, launchId: sale.id, kind: "other", amount: 1, currency: "USD", incurredOn: "2026-01-01" })).rejects.toMatchObject({ code: "COST_TARGET" });

    const last = await campaignIntelligence(ws, { model: "last_touch" });
    const sl = last.groups.find((g) => g.id === sale.id)!, tl = last.groups.find((g) => g.id === teaser.id)!;
    expect(sl.conversions).toMatchObject({ verified: 2, credited: 2, estimated: true }); // part of a multi-touch journey
    expect(tl.conversions.credited).toBe(0);
    expect(sl.funnel.clicks).toBe(2); // bot excluded
    expect(sl.funnel.exposure).toBeNull(); // no published posts: unavailable, not zero
    expect(sl.roas).toBe(3); // 120 / 40
    expect(sl.costPerPayingCustomer).toEqual({ currency: "USD", amount: 20 });
    expect(last.totals).toMatchObject({ conversions: 3, unattributed: 1, multiTouchConversions: 1 });

    const lin = await campaignIntelligence(ws, { model: "linear" });
    expect(lin.groups.find((g) => g.id === teaser.id)!.conversions).toMatchObject({ verified: 0, credited: 0.5, estimated: true });
    expect(lin.groups.find((g) => g.id === sale.id)!.revenue.credited).toEqual({ USD: 75 });
    const first = await campaignIntelligence(ws, { model: "first_touch" });
    expect(first.groups.find((g) => g.id === teaser.id)!.revenue.credited).toEqual({ USD: 90 });

    // Different currencies: no ROAS rather than a wrong one.
    await addCost(ws, "user:x", { campaignId: sale.id, kind: "ad_spend", amount: 5000, currency: "NGN", incurredOn: new Date().toISOString().slice(0, 10) });
    expect((await campaignIntelligence(ws)).groups.find((g) => g.id === sale.id)!.roas).toBeNull();
  });

  it("legacy conversions keep their link attribution; launches appear as their own group; Boost can read it, Scout cannot", async () => {
    const link = await createTrackedLink(ws, owner, { destinationUrl: "https://shop.example.com/x" });
    await q(`INSERT INTO conversions(workspace_id, link_id, occurred_at, revenue, currency, source, attribution_basis) VALUES ($1,$2, now() - interval '1 hour', 5, 'USD', 'webhook', 'link_code')`, [ws, link.id]);
    const ci = await campaignIntelligence(ws);
    expect(ci.groups.find((g) => g.key === "other")!.conversions).toMatchObject({ verified: 1, credited: 1, estimated: false });
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "boost" };
    expect((await executeTool(ctx, "campaign_intelligence", { model: "linear" })).status).toBe("ok");
    expect((await executeTool({ ...ctx, agent: "scout" }, "campaign_intelligence", {})).status).toBe("denied");
  });
});
