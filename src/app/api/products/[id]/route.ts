import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { validatePurchaseUrl } from "@/lib/urls";
import { AppError, notFound } from "@/lib/errors";
import { bumpPolicy } from "@/domain/campaigns";
import { ProductInput } from "../route";

const Patch = ProductInput.partial().extend({ confirmUrl: z.boolean().optional(), archive: z.boolean().optional() });

type P = { id: string; purchase_url: string | null; approved_description: string; approved_facts: string[]; price: string | null; currency: string | null; url_confirmed_at: Date | null };

export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, Patch);
  return tx(async (c) => {
    const p = await q1<P>(`SELECT * FROM products WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [ws.id, params.id], c);
    if (!p) throw notFound("Product");
    const url = b.purchaseUrl === undefined ? p.purchase_url : b.purchaseUrl ? validatePurchaseUrl(b.purchaseUrl) : null;
    const urlChanged = url !== p.purchase_url;
    const factsChanged = urlChanged || (b.approvedDescription !== undefined && b.approvedDescription !== p.approved_description) ||
      (b.approvedFacts !== undefined && JSON.stringify(b.approvedFacts) !== JSON.stringify(p.approved_facts)) ||
      (b.price !== undefined && (b.price ?? null) !== p.price) || (b.currency !== undefined && (b.currency ?? null) !== p.currency);
    if (b.coverAssetId) {
      const a = await q1(`SELECT 1 FROM assets WHERE workspace_id=$1 AND id=$2 AND kind='image' AND deleted_at IS NULL`, [ws.id, b.coverAssetId], c);
      if (!a) throw notFound("Cover image");
    }
    if (b.confirmUrl && !url) throw new AppError("NO_URL", "There is no URL to confirm", 422);
    await q(
      `UPDATE products SET name=COALESCE($3,name), kind=COALESCE($4,kind), approved_description=COALESCE($5,approved_description),
         approved_facts=COALESCE($6,approved_facts), purchase_url=$7, price=$8, currency=$9,
         cover_asset_id=CASE WHEN $10::boolean THEN $11::uuid ELSE cover_asset_id END,
         url_confirmed_at=CASE WHEN $12::boolean THEN now() WHEN $13::boolean THEN NULL ELSE url_confirmed_at END,
         facts_version=facts_version + CASE WHEN $14::boolean THEN 1 ELSE 0 END,
         status=CASE WHEN $15::boolean THEN 'ARCHIVED' ELSE status END, updated_at=now()
       WHERE id=$1 AND workspace_id=$2`,
      [p.id, ws.id, b.name ?? null, b.kind ?? null, b.approvedDescription ?? null, b.approvedFacts ?? null, url,
        b.price === undefined ? p.price : b.price, b.currency === undefined ? p.currency : b.currency,
        b.coverAssetId !== undefined, b.coverAssetId ?? null, Boolean(b.confirmUrl), urlChanged, factsChanged, Boolean(b.archive)],
      c,
    );
    if (factsChanged || b.archive) {
      const camps = await q<{ id: string }>(`SELECT id FROM campaigns WHERE workspace_id=$1 AND $2 = ANY(product_ids) AND status IN ('ACTIVE','PAUSED')`, [ws.id, p.id], c);
      for (const cp of camps) await bumpPolicy(c, cp.id, "product facts, price or purchase link changed");
    }
    await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: b.confirmUrl ? "product.confirm_url" : "product.update", entityType: "product", entityId: p.id, metadata: { factsChanged, urlChanged } }, c);
    return { ok: true, factsChanged, urlNeedsConfirmation: urlChanged && Boolean(url) };
  });
});
