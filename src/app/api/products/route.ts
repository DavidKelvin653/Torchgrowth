import { assertRoom } from "@/domain/plan-limits";
import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { validatePurchaseUrl } from "@/lib/urls";
import { AppError } from "@/lib/errors";

// Base has no defaults so PATCH (partial) never overwrites fields the client did not send.
export const ProductBase = z.object({
  name: z.string().trim().min(1).max(160),
  kind: z.enum(["book", "course", "service", "other"]),
  approvedDescription: z.string().max(1500),
  approvedFacts: z.array(z.string().trim().min(1).max(300)).max(20),
  purchaseUrl: z.string().max(500).nullable(),
  price: z.string().regex(/^\d+(\.\d{1,2})?$/).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  coverAssetId: z.string().uuid().nullable(),
});
export const ProductInput = ProductBase.extend({
  kind: ProductBase.shape.kind.default("book"),
  approvedDescription: ProductBase.shape.approvedDescription.default(""),
  approvedFacts: ProductBase.shape.approvedFacts.default([]),
  purchaseUrl: ProductBase.shape.purchaseUrl.optional(),
  price: ProductBase.shape.price.optional(),
  currency: ProductBase.shape.currency.optional(),
  coverAssetId: ProductBase.shape.coverAssetId.optional(),
});

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { products: await q(`SELECT * FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY created_at`, [ws.id]) };
});

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, ProductInput);
  await assertRoom(ws.id, "items");
  const url = b.purchaseUrl ? validatePurchaseUrl(b.purchaseUrl) : null;
  if ((b.price && !b.currency) || (!b.price && b.currency)) throw new AppError("PRICE_INCOMPLETE", "Enter both price and currency, or neither", 422);
  if (b.coverAssetId) {
    const a = await q1(`SELECT 1 FROM assets WHERE workspace_id=$1 AND id=$2 AND kind='image' AND deleted_at IS NULL`, [ws.id, b.coverAssetId]);
    if (!a) throw new AppError("NOT_FOUND", "Cover image not found", 404);
  }
  const p = await q1<{ id: string }>(
    `INSERT INTO products(workspace_id, name, kind, approved_description, approved_facts, purchase_url, price, currency, cover_asset_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [ws.id, b.name, b.kind, b.approvedDescription, b.approvedFacts, url, b.price ?? null, b.currency ?? null, b.coverAssetId ?? null],
  );
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "product.create", entityType: "product", entityId: p!.id });
  return { id: p!.id };
});
