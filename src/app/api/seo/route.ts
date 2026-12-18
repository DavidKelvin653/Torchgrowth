import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { addSeoTask, addSite, auditPage, importSearchConsole, setSeoTask } from "@/domain/seo";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "seo op", 120, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = `user:${user.id}`;
  switch (op) {
    case "site.add": return addSite(ws.id, actor, b.site);
    case "audit": return auditPage(ws.id, actor, z.string().uuid().parse(b.siteId), typeof b.path === "string" ? b.path : "/");
    case "import": return importSearchConsole(ws.id, actor, z.string().max(2_000_000).parse(b.csv), z.string().parse(b.periodEnd));
    case "task.add": return addSeoTask(ws.id, actor, b.task);
    case "task.status": await setSeoTask(ws.id, z.string().uuid().parse(b.id), z.enum(["open", "done", "dismissed"]).parse(b.status)); return { ok: true };
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
