import fs from "node:fs";
import { Readable } from "node:stream";
import { authed } from "@/lib/api";
import { q1 } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { isUuid } from "@/lib/workspace";
import type { AssetRow } from "@/domain/assets";
import { assetPath } from "@/media/storage";

// Authenticated media download. <img>/<video> tags send cookies but no custom headers, so access is
// authorized by the requesting user's membership of the asset's own workspace.
export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  if (!isUuid(params.id)) throw notFound("Asset");
  const a = await q1<AssetRow>(
    `SELECT a.* FROM assets a JOIN workspace_members m ON m.workspace_id=a.workspace_id
      WHERE a.id=$1 AND m.user_id=$2 AND m.role<>'staff' AND a.deleted_at IS NULL`,
    [params.id, user.id],
  );
  if (!a) throw notFound("Asset");
  const p = assetPath(a.storage_key);
  const stat = await fs.promises.stat(p);
  const range = req.headers.get("range");
  const headers: Record<string, string> = { "Content-Type": a.mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes", "Content-Disposition": "inline" };
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (m) {
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${stat.size}` } });
    const stream = Readable.toWeb(fs.createReadStream(p, { start, end })) as ReadableStream;
    return new Response(stream, { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(p)) as ReadableStream, { headers: { ...headers, "Content-Length": String(stat.size) } });
});
