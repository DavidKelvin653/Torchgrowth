import sharp from "sharp";
import { addBytes, mayServe } from "@/domain/hosting";
import { cachedImage } from "@/lib/image-cache";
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
  if (!(await mayServe(a.workspace_id, "image"))) return new Response("Temporarily unavailable", { status: 503, headers: { "Retry-After": "3600" } });
  const width = new URL(req.url).searchParams.get("w") === "800" ? 800 : 1600; // two sizes only, so nobody can request endless variants
  const img = await cachedImage(`${id}:${width}`, () => sharp(assetPath(a.storage_key)).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer());
  await addBytes(a.workspace_id, img.length);
  return new Response(new Uint8Array(img), { headers: { "Content-Type": "image/webp", "Content-Length": String(img.length), "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}
