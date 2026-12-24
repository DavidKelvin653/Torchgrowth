import sharp from "sharp";
import { publicImage } from "@/domain/pages";
import { SITE_HEADER } from "@/lib/domain-routing";
import { isUuid } from "@/lib/workspace";
import { assetPath } from "@/media/storage";

export const dynamic = "force-dynamic";
/** Images on live pages. Resized, and rewritten so camera details such as location are removed. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const a = isUuid(id) ? await publicImage(id, req.headers.get(SITE_HEADER)) : null;
  if (!a) return new Response("Not found", { status: 404 });
  const img = await sharp(assetPath(a.storage_key)).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  return new Response(new Uint8Array(img), { headers: { "Content-Type": "image/webp", "Content-Length": String(img.length), "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}
