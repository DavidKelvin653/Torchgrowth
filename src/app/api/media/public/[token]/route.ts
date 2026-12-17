import fs from "node:fs";
import { Readable } from "node:stream";
import sharp from "sharp";
import { q1 } from "@/lib/db";
import { verifyMediaToken } from "@/lib/signed-media";
import { assetPath } from "@/media/storage";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };

// Public, time-limited asset URL for platforms that fetch media by URL (Instagram). No listing, no other files.
// A ".jpg" suffix asks for a JPEG rendition of an image (Instagram accepts JPEG only).
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const token = (await ctx.params).token;
  const assetId = verifyMediaToken(token);
  if (!assetId) return new Response("Not found", { status: 404 });
  const a = await q1<{ storage_key: string; mime: string; byte_size: string; kind: string }>(
    `SELECT storage_key, mime, byte_size, kind FROM assets WHERE id=$1 AND deleted_at IS NULL AND validation_status='VALID' AND kind <> 'audio'`, [assetId]);
  if (!a) return new Response("Not found", { status: 404 });
  if (token.endsWith(".jpg") && a.mime !== "image/jpeg") {
    if (!a.kind.includes("image")) return new Response("Not found", { status: 404 });
    const jpg = await sharp(assetPath(a.storage_key)).rotate().flatten({ background: "#ffffff" }).toColorspace("srgb").jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    return new Response(new Uint8Array(jpg), { headers: { ...HEADERS, "Content-Type": "image/jpeg", "Content-Length": String(jpg.length) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(assetPath(a.storage_key))) as ReadableStream, {
    headers: { ...HEADERS, "Content-Type": a.mime, "Content-Length": a.byte_size },
  });
}
