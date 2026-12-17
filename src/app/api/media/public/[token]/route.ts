import fs from "node:fs";
import { Readable } from "node:stream";
import { q1 } from "@/lib/db";
import { verifyMediaToken } from "@/lib/signed-media";
import { assetPath } from "@/media/storage";

export const dynamic = "force-dynamic";

// Public, time-limited asset URL for platforms that fetch media by URL (Instagram). No listing, no other files.
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const assetId = verifyMediaToken((await ctx.params).token);
  if (!assetId) return new Response("Not found", { status: 404 });
  const a = await q1<{ storage_key: string; mime: string; byte_size: string }>(
    `SELECT storage_key, mime, byte_size FROM assets WHERE id=$1 AND deleted_at IS NULL AND validation_status='VALID' AND kind <> 'audio'`, [assetId]);
  if (!a) return new Response("Not found", { status: 404 });
  return new Response(Readable.toWeb(fs.createReadStream(assetPath(a.storage_key))) as ReadableStream, {
    headers: { "Content-Type": a.mime, "Content-Length": a.byte_size, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" },
  });
}
