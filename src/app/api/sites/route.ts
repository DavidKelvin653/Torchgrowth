import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { generateSite } from "@/domain/site-ai";
import { addPage, arrange, createSite, deleteSite, duplicateSite, publishSite, removePage, restoreRelease, takeOffline, updateSite } from "@/domain/sites";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "website", 240, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = `user:${user.id}`, id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "create": return createSite(ws.id, actor, b.site);
    case "generate": await limit(user, "website_ai", 10, 3600); return generateSite(ws.id, user.id, b.site);
    case "duplicate": return duplicateSite(ws.id, actor, id(), b.site);
    case "delete": return deleteSite(ws.id, user.id, id());
    case "update": return updateSite(ws.id, actor, id(), b.site);
    case "page.add": return addPage(ws.id, actor, id(), b.page);
    case "page.remove": return removePage(ws.id, actor, id(), z.string().uuid().parse(b.pageId));
    case "arrange": return arrange(ws.id, actor, id(), b.pages);
    // The reviewer publishes what they were looking at; a change made meanwhile is refused.
    case "publish": return publishSite(ws.id, user.id, id(), { note: z.string().max(200).optional().parse(b.note), fingerprint: z.string().length(64).optional().parse(b.fingerprint) });
    case "restore": return restoreRelease(ws.id, user.id, id(), z.number().int().min(1).parse(b.release));
    case "offline": return takeOffline(ws.id, user.id, id());
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
