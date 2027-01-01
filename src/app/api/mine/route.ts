import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { requireWorkspace } from "@/lib/workspace";
import { addIdea } from "@/joint/joint";
import { giveBack, myReply, myStatus } from "@/domain/mine";

/** The only route that the "Own customers" role can use. Each function checks that the chat belongs to this person. */
export const POST = authed(async ({ req, user }) => {
  const ws = await requireWorkspace(user.id, req.headers.get("x-workspace-id"), undefined, true);
  await limit(user, "my customers", 300, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, id = z.string().uuid().parse(b.id);
  switch (b.op) {
    case "reply": return myReply(ws.id, user.id, id, z.string().parse(b.body));
    case "status": return myStatus(ws.id, user.id, id, z.enum(["open", "closed"]).parse(b.status));
    case "back": return giveBack(ws.id, user.id, id, z.string().trim().min(3, "Say why, in a few words").max(300).parse(b.reason));
    case "idea": return addIdea(ws.id, user.id, id, b.body);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
