import { authed, limit, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { ingestUpload } from "@/domain/assets";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { assets: await q(`SELECT id, kind, original_name, mime, width, height, duration_ms, byte_size, validation_status, validation_error, rights_confirmed, template_id, created_at FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 200`, [ws.id]) };
});

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "upload", 60, 3600);
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > env().MAX_VIDEO_BYTES + 1024 * 1024) throw new AppError("FILE_TOO_LARGE", "Upload too large", 413);
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new AppError("NO_FILE", "Choose a file to upload", 422);
  const rights = form.get("rightsConfirmed") === "true";
  const data = Buffer.from(await file.arrayBuffer());
  const a = await ingestUpload(ws.id, user.id, { name: file.name, data }, rights);
  return { asset: { id: a.id, kind: a.kind, validation_status: a.validation_status, validation_error: a.validation_error } };
});
