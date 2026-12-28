import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { draftFor, publish, withdraw } from "@/domain/privacy";
import { preview, RulesInput, saveRules } from "@/domain/retention";

/** Only the owner of the business (roles.ts). */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "privacy", 120, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (b.op) {
    case "preview": return preview(ws.id, RulesInput.parse(b.rules));
    case "rules": return saveRules(ws.id, user.id, b.rules);
    case "draft": return { body: await draftFor(ws.id, z.string().trim().max(200).parse(b.contact ?? "")) };
    case "publish": return publish(ws.id, user.id, b.notice);
    case "withdraw": return withdraw(ws.id, user.id);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
