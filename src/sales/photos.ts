import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";

/** Photos of an item. The first one goes with every offer, the others when a customer asks to see more. */
export const MAX_PHOTOS = 10;
const Input = z.object({ id: z.string().uuid(), assetId: z.string().uuid() }).strict();
export async function changePhoto(workspaceId: string, userId: string, what: "add" | "remove" | "first", raw: unknown) {
  const { id, assetId } = Input.parse(raw);
  return tx(async (c) => {
    const p = await q1<{ cover: string | null }>(`SELECT cover_asset_id cover FROM products WHERE workspace_id=$1 AND id=$2 AND status='ACTIVE' FOR UPDATE`, [workspaceId, id], c); if (!p) throw notFound("Item");
    const put = (asset: string, position: number) => q(`INSERT INTO item_photos(workspace_id, product_id, asset_id, position) VALUES ($1,$2,$3,$4) ON CONFLICT (product_id, asset_id) DO UPDATE SET position=EXCLUDED.position`, [workspaceId, id, asset, position], c);
    if (what === "remove") {
      const gone = await q(`DELETE FROM item_photos WHERE product_id=$1 AND asset_id=$2 RETURNING 1`, [id, assetId], c);
      if (!gone.length && p.cover !== assetId) throw notFound("Photo");
      await q(`UPDATE products SET cover_asset_id=NULL WHERE id=$1 AND cover_asset_id=$2`, [id, assetId], c);
    } else {
      const a = await q1<{ rights_confirmed: boolean }>(`SELECT rights_confirmed FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL AND kind IN ('image','rendered_image') AND validation_status='VALID'`, [workspaceId, assetId], c);
      if (!a) throw notFound("Photo"); if (!a.rights_confirmed) throw new AppError("ASSET_RIGHTS_UNCONFIRMED", "Confirm in the Library that you may use this photo", 422);
      const at = (await q1<{ n: number; lo: number; hi: number }>(`SELECT count(*)::int n, COALESCE(min(position),0)::int lo, COALESCE(max(position),0)::int hi FROM item_photos WHERE product_id=$1`, [id], c))!;
      // The picture the product already had stays the first one.
      if (!at.n && p.cover && p.cover !== assetId) { await put(p.cover, 0); at.n++; }
      if (what === "add" && at.n >= MAX_PHOTOS) throw new AppError("TOO_MANY", `An item can have ${MAX_PHOTOS} photos`, 409);
      await put(assetId, what === "first" ? at.lo - 1 : at.hi + 1);
    }
    await audit({ workspaceId, actor: `user:${userId}`, action: `sales.photo_${what}`, entityType: "product", entityId: id, metadata: { assetId } }, c);
    return { ok: true };
  });
}
