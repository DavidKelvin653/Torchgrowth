import fs from "node:fs";
import { Readable } from "node:stream";
import { authed } from "@/lib/api";
import { cookies } from "next/headers";
import { WORKSPACE_COOKIE } from "@/lib/auth";
import { requireWorkspace } from "@/lib/workspace";
import { getAsset } from "@/domain/assets";
import { assetPath } from "@/media/storage";

// Authenticated media download (img/video tags send cookies, not custom headers; workspace comes from the cookie, verified).
export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const wsId = req.headers.get("x-workspace-id") ?? (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const ws = await requireWorkspace(user.id, wsId);
  const a = await getAsset(ws.id, params.id);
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
