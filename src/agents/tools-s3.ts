import { z } from "zod";
import { q } from "@/lib/db";
import { maskEmail } from "@/domain/customers";
import { addSeoTask, auditPage, keywordReport, listSeoTasks, listSites } from "@/domain/seo";
import { affiliateOverview, decideAffiliate, draftPromotion, setPromotion, storePerformance } from "@/domain/commerce";
import { actor, def, Empty, guarded, ok, uuid } from "./tools-kit";

// ---- Torch SEO ---------------------------------------------------------------------------------------
def({
  id: "seo_sites", title: "Registered websites", permission: "read", input: Empty,
  description: "Websites the owner registered and confirmed as theirs, with the latest audit score.",
  async run(ctx) { const s = await listSites(ctx.workspaceId); return ok(s, `${s.length} site(s)`); },
});
def({
  id: "seo_audit", title: "Audit a page", permission: "read", input: z.object({ siteId: uuid, path: z.string().trim().max(300).default("/") }).strict(),
  description: "Fetches one page of a registered website (public HTTPS, size and time limits) and checks title, description, indexability, headings, canonical, mobile viewport, alt text, Open Graph, structured data, content length, internal links, response time, robots.txt and sitemap.xml. Returns a score and concrete fixes.",
  run: (ctx, i) => guarded(async () => { const r = await auditPage(ctx.workspaceId, actor(ctx), i.siteId, i.path); return ok(r, `Score ${r.score}/100, ${r.issues.length} issue(s)`); }),
});
def({
  id: "seo_keyword_report", title: "Search keywords", permission: "read", input: z.object({ limit: z.number().int().min(1).max(100).default(30) }).strict(),
  description: "Queries from the owner's Google Search Console exports: clicks, impressions, CTR, position and change, plus 'striking distance' (position 8–20) and low-CTR top-5 opportunities. No search-volume estimates.",
  async run(ctx, i) { const r = await keywordReport(ctx.workspaceId, i.limit); return ok(r, r.keywords.length ? `${r.keywords.length} keyword(s)` : "No Search Console data imported yet"); },
});
def({
  id: "seo_add_task", title: "Record an SEO task", permission: "draft",
  input: z.object({ url: z.string().url().max(500).nullable().default(null), issue: z.string().trim().min(3).max(300), recommendation: z.string().trim().min(3).max(1000), priority: z.enum(["low", "normal", "high"]).default("normal") }).strict(),
  description: "Adds an optimisation task (e.g. a better title for a page) to the owner's SEO task list. Torch never edits the website itself.",
  run: (ctx, i) => guarded(async () => ok(await addSeoTask(ctx.workspaceId, actor(ctx), i), "Task recorded")),
});
def({
  id: "seo_tasks", title: "SEO tasks", permission: "read", input: z.object({ status: z.enum(["open", "done", "dismissed"]).default("open") }).strict(),
  description: "The owner's SEO optimisation tasks.",
  async run(ctx, i) { const t = await listSeoTasks(ctx.workspaceId, i.status); return ok(t, `${t.length} task(s)`); },
});

// ---- Torch Commerce ----------------------------------------------------------------------------------
def({
  id: "commerce_performance", title: "Store performance", permission: "read", input: z.object({ days: z.number().int().min(1).max(365).default(30) }).strict(),
  description: "Orders, revenue and average order value per currency, refunds, top products, repeat-customer rate, promotion usage and cart recovery, from orders your store reported or the owner entered.",
  async run(ctx, i) { const r = await storePerformance(ctx.workspaceId, i.days); return ok(r, `${r.currencies.reduce((n, c) => n + c.orders, 0)} order(s) in ${i.days} days`); },
});
def({
  id: "commerce_recent_orders", title: "Recent orders", permission: "read", input: z.object({ limit: z.number().int().min(1).max(50).default(20) }).strict(),
  description: "Latest orders with masked customer email, status, total, items and codes used.",
  async run(ctx, i) {
    const r = await q<{ external_ref: string; status: string; total: string; currency: string; items: unknown; promo_code: string | null; affiliate_code: string | null; occurred_at: Date; email: string | null }>(
      `SELECT o.external_ref, o.status, o.total::text, o.currency, o.items, o.promo_code, o.affiliate_code, o.occurred_at, c.email FROM commerce_orders o LEFT JOIN contacts c ON c.id=o.contact_id WHERE o.workspace_id=$1 ORDER BY o.occurred_at DESC LIMIT $2`, [ctx.workspaceId, i.limit]);
    return ok(r.map((x) => ({ ...x, email: maskEmail(x.email) })), `${r.length} order(s)`);
  },
});
def({
  id: "commerce_draft_promotion", title: "Draft a promotion", permission: "draft",
  input: z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/), description: z.string().trim().min(3).max(300), kind: z.enum(["percent", "fixed", "free_shipping"]), value: z.number().min(0).max(1e9).default(0), currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }) }).strict(),
  description: "Drafts a discount code record (the owner must also create it in their store). Honest offers only: no fake 'was' prices or false scarcity.",
  run: (ctx, i) => guarded(async () => ok(await draftPromotion(ctx.workspaceId, actor(ctx), i), `Promotion ${i.code} drafted`)),
});
def({
  id: "commerce_activate_promotion", title: "Activate a promotion", permission: "control", sensitive: true, input: z.object({ promotionId: uuid }).strict(),
  description: "Marks a drafted promotion active after the owner approves.",
  run: (ctx, i) => guarded(async () => { await setPromotion(ctx.workspaceId, ctx.userId ?? "", i.promotionId, "active"); return ok({ promotionId: i.promotionId }, "Promotion active"); }),
});

// ---- Torch Affiliate ---------------------------------------------------------------------------------
def({
  id: "affiliate_overview", title: "Affiliate programme", permission: "read", input: Empty,
  description: "Partners (masked email), status, commission terms, referral clicks, attributed sales and commission totals (pending/approved/paid). Torch records commissions; the owner pays partners outside Torch.",
  async run(ctx) {
    const a = await affiliateOverview(ctx.workspaceId);
    const program = await q(`SELECT slug, default_kind, default_rate::text, currency, cookie_days, published FROM affiliate_programs WHERE workspace_id=$1`, [ctx.workspaceId]);
    return ok({ program: program[0] ?? null, partners: a.map((x) => ({ ...x, email: maskEmail(x.email) })) }, `${a.length} partner(s)`);
  },
});
def({
  id: "affiliate_decide", title: "Approve or decline a partner", permission: "control", sensitive: true,
  input: z.object({ affiliateId: uuid, decision: z.enum(["active", "rejected", "paused"]), destinationUrl: z.string().url().max(500).optional() }).strict(),
  description: "Approves (optionally creating their tracked referral link), declines or pauses a partner, after the owner approves.",
  run: (ctx, i) => guarded(async () => ok(await decideAffiliate(ctx.workspaceId, `agent:${ctx.agent}`, i.affiliateId, i.decision, i.destinationUrl), `Partner ${i.decision}`)),
});
