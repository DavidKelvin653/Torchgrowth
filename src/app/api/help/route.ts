import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { requireWorkspace } from "@/lib/workspace";
import { ask, solved, writeMore } from "@/domain/support";

/** Everyone who works in a business may ask for help, whatever their role and also after the plan ended. */
export const POST = authed(async ({ req, user }) => {
  const ws = await requireWorkspace(user.id, req.headers.get("x-workspace-id"), undefined, true);
  await limit(user, "help", 20, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (b.op) {
    case "ask": return ask(ws.id, user.id, b.question);
    case "more": return writeMore(ws.id, user.id, b.message);
    case "solved": return solved(ws.id, user.id, z.string().uuid().parse(b.id));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
