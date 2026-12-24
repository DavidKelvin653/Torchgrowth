import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { createPage, publishPage, restoreVersion, savePage, unpublishPage } from "@/domain/pages";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "page", 240, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = `user:${user.id}`, id = () => z.string().uuid().parse(b.id), version = () => z.number().int().min(1).parse(b.version);
  switch (op) {
    case "create": return createPage(ws.id, actor, b.page);
    case "save": return savePage(ws.id, actor, id(), b.page);
    case "restore": return restoreVersion(ws.id, actor, id(), version());
    case "publish": return publishPage(ws.id, user.id, id(), version());
    case "unpublish": return unpublishPage(ws.id, user.id, id());
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
