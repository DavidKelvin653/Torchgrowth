import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { randomToken } from "@/lib/crypto";
import { canMessage, logInteraction, upsertContact } from "./customers";
import { createTrackedLink, recordConversion } from "./conversions";

/**
 * Commerce and Affiliate (specialists S3). Torch does not run a checkout or move money: orders and carts
 * arrive from the owner's store (signed webhook) or the owner's own entries; promotions are records of codes the owner
 * runs in their store; affiliate commissions are a ledger the owner settles outside Torch.
 */
export const OrderInput = z.object({
  externalRef: z.string().trim().min(1).max(120),
  status: z.enum(["paid", "refunded", "cancelled"]).default("paid"),
  email: z.string().trim().toLowerCase().email().nullable().default(null),
  name: z.string().trim().max(120).nullable().default(null),
  total: z.number().min(0).max(1e10),
  currency: z.string().regex(/^[A-Z]{3}$/),
  items: z.array(z.object({ name: z.string().trim().min(1).max(160), quantity: z.number().int().min(1).max(10000), unitPrice: z.number().min(0).max(1e10) }).strict()).max(100).default([]),
  promoCode: z.string().trim().toUpperCase().max(30).nullable().default(null),
  affiliateCode: z.string().trim().toUpperCase().max(20).nullable().default(null),
  linkCode: z.string().max(20).nullable().default(null),
  occurredAt: z.string().datetime({ offset: true }),
}).strict();

export async function recordOrder(workspaceId: string, actor: string, raw: unknown, source: "webhook" | "owner_entered", contactId: string | null = null) {
  const i = OrderInput.parse(raw);
  return tx(async (c) => {
    const contact = i.email ? (await upsertContact(workspaceId, actor, { email: i.email, name: i.name }, "order", c)).contact : contactId ? await q1<{ id: string }>(`SELECT id FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, contactId], c) : null;
    const prev = await q1<{ id: string; status: string }>(`SELECT id, status FROM commerce_orders WHERE workspace_id=$1 AND external_ref=$2 FOR UPDATE`, [workspaceId, i.externalRef], c);
    const r = await q1<{ id: string }>(`INSERT INTO commerce_orders(workspace_id, external_ref, contact_id, status, total, currency, items, promo_code, affiliate_code, link_code, source, occurred_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (workspace_id, external_ref) DO UPDATE SET status=EXCLUDED.status RETURNING id`,
      [workspaceId, i.externalRef, contact?.id ?? null, i.status, i.total, i.currency, JSON.stringify(i.items), i.promoCode, i.affiliateCode, i.linkCode, source, i.occurredAt], c);
    const orderId = r!.id;
    if (i.status === "paid" && !prev) {
      if (contact) {
        await q(`UPDATE contacts SET lifecycle='customer', updated_at=now() WHERE id=$1`, [contact.id], c);
        await logInteraction(workspaceId, contact.id, "order", `Order ${i.externalRef}: ${i.currency} ${i.total.toFixed(2)}`, { refType: "order", refId: orderId, at: new Date(i.occurredAt) }, c);
        await q(`UPDATE carts SET status='recovered', recovered_at=$3 WHERE workspace_id=$1 AND contact_id=$2 AND status='abandoned'`, [workspaceId, contact.id, i.occurredAt], c);
      }
      // Orders are also conversions, so Campaign Intelligence sees them.
      await recordConversion(workspaceId, { occurredAt: new Date(i.occurredAt), revenue: i.total, currency: i.currency, linkCode: i.linkCode, externalRef: `order:${i.externalRef}`, eventType: "purchase", source: source === "webhook" ? "webhook" : "owner_entered" }, actor).catch((e: AppError) => { if (e.code !== "NOT_FOUND") throw e; });
      if (i.affiliateCode) {
        const a = await q1<{ id: string; kind: string; rate: string; status: string }>(`SELECT id, kind, rate::text, status FROM affiliates WHERE workspace_id=$1 AND code=$2`, [workspaceId, i.affiliateCode], c);
        if (a?.status === "active") await q(`INSERT INTO commissions(workspace_id, affiliate_id, order_id, basis, amount, currency) VALUES ($1,$2,$3,'affiliate_code',$4,$5) ON CONFLICT DO NOTHING`,
          [workspaceId, a.id, orderId, a.kind === "percent" ? Math.round(i.total * Number(a.rate)) / 100 : Number(a.rate), i.currency], c);
      }
    }
    if (prev && i.status !== "paid") await q(`UPDATE commissions SET status=CASE WHEN status='paid' THEN status ELSE 'void' END, note=CASE WHEN status='paid' THEN 'Order refunded after payout: settle with the affiliate' ELSE 'Order refunded or cancelled' END, updated_at=now() WHERE order_id=$1`, [orderId], c);
    await audit({ workspaceId, actor, action: `order.${prev ? "update" : "record"}`, entityType: "order", entityId: orderId, metadata: { status: i.status, source } }, c);
    return { id: orderId, created: !prev };
  });
}

export const CartInput = z.object({ externalRef: z.string().trim().min(1).max(120), event: z.enum(["abandoned", "recovered"]), email: z.string().trim().toLowerCase().email().nullable().default(null), value: z.number().min(0).max(1e10), currency: z.string().regex(/^[A-Z]{3}$/), checkoutUrl: z.string().url().max(500).nullable().default(null), at: z.string().datetime({ offset: true }) }).strict();
/** Abandoned carts start "cart_abandoned" sequences only for people with email marketing consent. */
export async function recordCart(workspaceId: string, actor: string, raw: unknown) {
  const i = CartInput.parse(raw);
  return tx(async (c) => {
    const contact = i.email ? (await upsertContact(workspaceId, actor, { email: i.email }, "webhook", c)).contact : null;
    if (i.event === "recovered") { await q(`UPDATE carts SET status='recovered', recovered_at=$3 WHERE workspace_id=$1 AND external_ref=$2`, [workspaceId, i.externalRef, i.at], c); return { enrolled: 0 }; }
    await q(`INSERT INTO carts(workspace_id, external_ref, contact_id, value, currency, checkout_url, abandoned_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (workspace_id, external_ref) DO NOTHING`, [workspaceId, i.externalRef, contact?.id ?? null, i.value, i.currency, i.checkoutUrl, i.at], c);
    if (!contact || !(await canMessage(workspaceId, contact.id, "email", "marketing", c)).ok) return { enrolled: 0 };
    const { enrollFor } = await import("@/messaging/core");
    return { enrolled: await enrollFor(workspaceId, contact.id, "cart_abandoned", undefined, c) };
  });
}

// ---- promotions -----------------------------------------------------------------------------------
export const PromotionInput = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/), description: z.string().trim().min(3).max(300), kind: z.enum(["percent", "fixed", "free_shipping"]), value: z.number().min(0).max(1e9).default(0), currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }) }).strict();
export async function draftPromotion(workspaceId: string, actor: string, raw: unknown) {
  const i = PromotionInput.parse(raw);
  if (i.kind === "percent" && (i.value <= 0 || i.value > 90)) throw new AppError("BAD_VALUE", "Percentage discounts must be between 1 and 90", 422);
  if (i.kind === "fixed" && (!i.currency || i.value <= 0)) throw new AppError("BAD_VALUE", "Fixed discounts need an amount and currency", 422);
  if (new Date(i.endsAt) <= new Date(i.startsAt)) throw new AppError("BAD_DATES", "The end must be after the start", 422);
  const r = await q1<{ id: string }>(`INSERT INTO promotions(workspace_id, code, description, kind, value, currency, starts_at, ends_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [workspaceId, i.code, i.description, i.kind, i.value, i.currency, i.startsAt, i.endsAt, actor])
    .catch((e: { code?: string }) => { if (e.code === "23505") throw new AppError("CODE_TAKEN", "That code already exists", 409); throw e; });
  return { id: r!.id };
}
export async function setPromotion(workspaceId: string, userId: string, id: string, status: "active" | "ended") {
  const r = await q1(`UPDATE promotions SET status=$3, approved_by=CASE WHEN $3='active' THEN $4::uuid ELSE approved_by END WHERE workspace_id=$1 AND id=$2 AND status <> 'ended' RETURNING id`, [workspaceId, id, status, userId]);
  if (!r) throw notFound("Promotion");
  await audit({ workspaceId, actor: `user:${userId}`, action: `promotion.${status}`, entityType: "promotion", entityId: id });
}

export async function storePerformance(workspaceId: string, days = 30) {
  const byCur = await q<{ currency: string; orders: number; revenue: string; refunds: number; refunded: string | null }>(
    `SELECT currency, count(*) FILTER (WHERE status='paid')::int orders, COALESCE(sum(total) FILTER (WHERE status='paid'),0)::text revenue, count(*) FILTER (WHERE status='refunded')::int refunds, sum(total) FILTER (WHERE status='refunded')::text refunded
       FROM commerce_orders WHERE workspace_id=$1 AND occurred_at > now() - make_interval(days => $2) GROUP BY currency`, [workspaceId, days]);
  const top = await q<{ name: string; qty: number; revenue: string; currency: string }>(`SELECT i->>'name' AS name, sum((i->>'quantity')::int)::int qty, sum((i->>'quantity')::int * (i->>'unitPrice')::numeric)::text revenue, o.currency
      FROM commerce_orders o, jsonb_array_elements(o.items) i WHERE o.workspace_id=$1 AND o.status='paid' AND o.occurred_at > now() - make_interval(days => $2) GROUP BY 1, o.currency ORDER BY 3 DESC LIMIT 10`, [workspaceId, days]);
  const repeat = await q1<{ customers: number; repeaters: number }>(`SELECT count(*)::int customers, count(*) FILTER (WHERE n > 1)::int repeaters FROM (SELECT contact_id, count(*) n FROM commerce_orders WHERE workspace_id=$1 AND status='paid' AND contact_id IS NOT NULL GROUP BY contact_id) x`, [workspaceId]);
  const promos = await q<{ code: string; status: string; orders: number; revenue: string | null }>(`SELECT p.code, p.status, count(o.id)::int orders, sum(o.total)::text revenue FROM promotions p LEFT JOIN commerce_orders o ON o.workspace_id=p.workspace_id AND o.promo_code=p.code AND o.status='paid' WHERE p.workspace_id=$1 GROUP BY p.code, p.status ORDER BY 3 DESC`, [workspaceId]);
  const carts = await q1<{ abandoned: number; recovered: number; value: string | null }>(`SELECT count(*)::int abandoned, count(*) FILTER (WHERE status='recovered')::int recovered, sum(value) FILTER (WHERE status='recovered')::text value FROM carts WHERE workspace_id=$1 AND abandoned_at > now() - make_interval(days => $2)`, [workspaceId, days]);
  return {
    days, currencies: byCur.map((b) => ({ currency: b.currency, orders: b.orders, revenue: Number(b.revenue), averageOrder: b.orders ? Math.round((Number(b.revenue) / b.orders) * 100) / 100 : null, refunds: b.refunds, refunded: b.refunded ? Number(b.refunded) : 0 })),
    topProducts: top.map((t) => ({ ...t, revenue: Number(t.revenue) })), repeatRate: repeat?.customers ? Math.round((repeat.repeaters / repeat.customers) * 1000) / 10 : null,
    promotions: promos.map((p) => ({ ...p, revenue: p.revenue ? Number(p.revenue) : 0 })), carts: { abandoned: carts?.abandoned ?? 0, recovered: carts?.recovered ?? 0, recoveredValue: carts?.value ? Number(carts.value) : 0, recoveryRate: carts?.abandoned ? Math.round((carts.recovered / carts.abandoned) * 1000) / 10 : null },
    source: "Orders and carts reported by your store (signed webhook) or entered by you",
  };
}

// ---- affiliates -----------------------------------------------------------------------------------
export const ProgramInput = z.object({ slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,48}$/), terms: z.string().trim().min(30).max(5000), defaultKind: z.enum(["percent", "fixed"]), defaultRate: z.number().min(0).max(100000), currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null), cookieDays: z.number().int().min(1).max(365).default(30), published: z.boolean().default(false) }).strict();
export async function saveProgram(workspaceId: string, actor: string, raw: unknown) {
  const i = ProgramInput.parse(raw);
  if (i.defaultKind === "percent" && i.defaultRate > 50) throw new AppError("BAD_RATE", "Percentage commissions above 50% are refused as a likely mistake", 422);
  if (i.defaultKind === "fixed" && !i.currency) throw new AppError("CURRENCY_REQUIRED", "Fixed commissions need a currency", 422);
  await q(`INSERT INTO affiliate_programs(workspace_id, slug, terms, default_kind, default_rate, currency, cookie_days, published) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (workspace_id) DO UPDATE SET slug=EXCLUDED.slug, terms=EXCLUDED.terms, default_kind=EXCLUDED.default_kind, default_rate=EXCLUDED.default_rate, currency=EXCLUDED.currency, cookie_days=EXCLUDED.cookie_days, published=EXCLUDED.published, updated_at=now()`,
    [workspaceId, i.slug, i.terms, i.defaultKind, i.defaultRate, i.currency, i.cookieDays, i.published]).catch((e: { code?: string }) => { if (e.code === "23505") throw new AppError("SLUG_TAKEN", "That address is taken", 409); throw e; });
  await audit({ workspaceId, actor, action: "affiliate.program_save", entityType: "workspace", entityId: workspaceId, metadata: { published: i.published } });
}
export const publicProgram = (slug: string) => q1<{ workspace_id: string; slug: string; terms: string; default_kind: string; default_rate: string; currency: string | null; cookie_days: number; brand: string }>(
  `SELECT p.*, w.name brand FROM affiliate_programs p JOIN workspaces w ON w.id=p.workspace_id WHERE p.slug=$1 AND p.published AND w.status='ACTIVE'`, [slug]);

/** Public application (people apply themselves; nobody is messaged unsolicited). */
export async function applyAffiliate(slug: string, raw: unknown) {
  const i = z.object({ name: z.string().trim().min(1).max(120), email: z.string().trim().toLowerCase().email(), website: z.string().url().max(300).nullable().default(null), acceptTerms: z.literal(true, { message: "Accept the programme terms" }), website2: z.string().max(0).optional() }).strict().parse(raw);
  const p = await publicProgram(slug);
  if (!p) throw notFound("Programme");
  const code = randomToken(6).replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8).padEnd(6, "X");
  await q(`INSERT INTO affiliates(workspace_id, name, email, website, code, kind, rate, terms_accepted_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now()) ON CONFLICT (workspace_id, email) DO NOTHING`, [p.workspace_id, i.name, i.email, i.website, code, p.default_kind, p.default_rate]);
  return { ok: true };
}
export async function decideAffiliate(workspaceId: string, actor: string, id: string, status: "active" | "paused" | "rejected", destinationUrl?: string) {
  const a = await q1<{ id: string; code: string; status: string }>(`UPDATE affiliates SET status=$3 WHERE workspace_id=$1 AND id=$2 RETURNING id, code, status`, [workspaceId, id, status]);
  if (!a) throw notFound("Affiliate");
  let link: { shortUrl: string } | null = null;
  if (status === "active" && destinationUrl) {
    link = await createTrackedLink(workspaceId, actor.replace(/^user:/, ""), { destinationUrl, label: `Affiliate ${a.code}` }, actor);
    await q(`UPDATE tracked_links SET affiliate_id=$2 WHERE workspace_id=$1 AND code=$3`, [workspaceId, id, link.shortUrl.split("/r/")[1]]);
  }
  await audit({ workspaceId, actor, action: `affiliate.${status}`, entityType: "affiliate", entityId: id });
  return { link };
}

/** Accrues commissions for conversions that came through an active affiliate's referral link (worker + on demand). */
export async function accrueReferralCommissions(workspaceId?: string) {
  const rows = await q<{ conv: string; ws: string; aff: string; kind: string; rate: string; revenue: string | null; currency: string | null; pcur: string | null }>(
    `SELECT v.id conv, v.workspace_id ws, a.id aff, a.kind, a.rate::text, v.revenue::text, v.currency, p.currency pcur FROM conversions v JOIN tracked_links l ON l.id=v.link_id JOIN affiliates a ON a.id=l.affiliate_id AND a.status='active'
       LEFT JOIN affiliate_programs p ON p.workspace_id=v.workspace_id
      WHERE ($1::uuid IS NULL OR v.workspace_id=$1) AND v.event_type IN ('purchase','subscription') AND NOT EXISTS (SELECT 1 FROM commissions c WHERE c.conversion_id=v.id)
        AND NOT EXISTS (SELECT 1 FROM commerce_orders o WHERE o.workspace_id=v.workspace_id AND v.external_ref='order:' || o.external_ref AND o.affiliate_code IS NOT NULL)`, [workspaceId ?? null]);
  let n = 0;
  for (const r of rows) {
    const currency = r.kind === "percent" ? r.currency : r.pcur;
    if (!currency || (r.kind === "percent" && !r.revenue)) continue; // nothing to compute from: skipped, not guessed
    const amount = r.kind === "percent" ? Math.round(Number(r.revenue) * Number(r.rate)) / 100 : Number(r.rate);
    await q(`INSERT INTO commissions(workspace_id, affiliate_id, conversion_id, basis, amount, currency) VALUES ($1,$2,$3,'referral_link',$4,$5) ON CONFLICT DO NOTHING`, [r.ws, r.aff, r.conv, amount, currency]);
    n++;
  }
  return n;
}
export async function setCommission(workspaceId: string, actor: string, id: string, status: "approved" | "paid" | "void", note?: string) {
  const r = await q1(`UPDATE commissions SET status=$3, note=COALESCE($4, note), updated_at=now() WHERE workspace_id=$1 AND id=$2 AND status <> 'void' RETURNING id`, [workspaceId, id, status, note ?? null]);
  if (!r) throw notFound("Commission");
  await audit({ workspaceId, actor, action: `commission.${status}`, entityType: "commission", entityId: id, metadata: { note: note ?? null } });
}
export async function affiliateOverview(workspaceId: string) {
  return q<{ id: string; name: string; email: string; code: string; status: string; kind: string; rate: string; clicks: number; conversions: number; pending: string | null; approved: string | null; paid: string | null; currency: string | null }>(
    `SELECT a.id, a.name, a.email, a.code, a.status, a.kind, a.rate::text,
       (SELECT count(*)::int FROM link_clicks lc JOIN tracked_links l ON l.id=lc.link_id WHERE l.affiliate_id=a.id AND lc.device <> 'bot') clicks,
       (SELECT count(*)::int FROM commissions c WHERE c.affiliate_id=a.id AND c.status <> 'void') conversions,
       (SELECT sum(amount)::text FROM commissions c WHERE c.affiliate_id=a.id AND c.status='pending') pending,
       (SELECT sum(amount)::text FROM commissions c WHERE c.affiliate_id=a.id AND c.status='approved') approved,
       (SELECT sum(amount)::text FROM commissions c WHERE c.affiliate_id=a.id AND c.status='paid') paid,
       (SELECT max(currency) FROM commissions c WHERE c.affiliate_id=a.id) currency
     FROM affiliates a WHERE a.workspace_id=$1 ORDER BY a.status, a.created_at DESC`, [workspaceId]);
}
