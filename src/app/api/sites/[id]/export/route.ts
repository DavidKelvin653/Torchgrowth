import { NextResponse } from "next/server";
import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { audit } from "@/lib/audit";
import { requireWs } from "@/lib/page";
import { exportSite } from "@/domain/site-export";

/** A download link, so the brand comes from the signed-in person's current brand and not from a header. */
export const GET = authed(async ({ user, params }) => {
  const { ws } = await requireWs();
  await limit(user, "site_export", 20, 3600);
  const id = z.string().uuid().parse(params.id), f = await exportSite(ws.id, id);
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "site.export", entityType: "site", entityId: id });
  return new NextResponse(new Uint8Array(f.data), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${f.name}"`, "Cache-Control": "no-store" } });
});
