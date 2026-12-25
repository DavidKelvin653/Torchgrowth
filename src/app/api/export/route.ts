import { Readable } from "node:stream";
import { authed, limit } from "@/lib/api";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { requireWorkspace } from "@/lib/workspace";
import { zipStream } from "@/lib/zip-stream";
import { assertExportFree, exportEntries } from "@/domain/export-all";

/** Everything, for the business's owner. Never limited by a plan. A plain link, so the browser downloads it and the page stays. */
export const GET = authed(async ({ req, user }) => {
  const ws = await requireWorkspace(user.id, req.nextUrl.searchParams.get("ws"));
  if (ws.role !== "owner") throw new AppError("FORBIDDEN_ROLE", "Only the owner of this business can download everything", 403);
  // Another site must not be able to start this in the owner's browser.
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") === "cross-site") throw new AppError("CSRF_REJECTED", "Open this from Torch", 403);
  assertExportFree();
  await limit(user, "full download", 6, 3600);
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "export.start", entityType: "workspace", entityId: ws.id });
  const slug = ws.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "business";
  return new Response(Readable.toWeb(Readable.from(zipStream(exportEntries(ws.id, user.id)), { objectMode: false })) as ReadableStream, { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${slug}-${new Date().toISOString().slice(0, 10)}.zip"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
});
