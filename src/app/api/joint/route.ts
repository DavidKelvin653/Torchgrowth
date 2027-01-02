import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError, notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { approveOffer, changeJoint, complain, createJoint, giveTo, ideaDone, proposePartner, share, startJoint, stopJoint, withdrawOffer } from "@/joint/joint";

/** Shared missions. Who may do what is in lib/roles.ts. Nothing here sends, publishes or spends. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "shared missions", 200, 3600);
  const { op, id: raw, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>; 
  // A mission that exists can always be looked after, also when the studios are switched off again.
  if (op === "create") { if (!(await studiosOn())) throw notFound("Page"); return createJoint(ws, user.id, b); }
  const id = z.string().uuid().parse(raw);
  switch (op) {
    case "change": return changeJoint(ws.id, user.id, id, b);
    case "offer": return approveOffer(ws.id, user.id, id, b);
    case "withdraw": return withdrawOffer(ws.id, user.id, id);
    case "start": return startJoint(ws.id, user.id, id);
    case "pause": case "end": return stopJoint(ws.id, user.id, id, op);
    case "idea": return ideaDone(ws.id, id, z.string().parse(b.idea));
    case "complaint": return complain(ws.id, user.id, id, b);
    case "partner": return proposePartner(ws.id, user.id, id, b);
    case "give": return giveTo(ws.id, user.id, id, z.string().uuid().parse(b.user));
    case "share": return share(ws.id, user.id, id, z.string().uuid().parse(b.user), z.boolean().parse(b.on));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
