import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { addFashion, addSamples, removeReply, removeSamples, saveReply, saveSizes } from "@/orders/packs";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "packs", 300, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, actor = `user:${user.id}`;
  switch (op) {
    case "fashion": return addFashion(ws.id, user.id, b.settings);
    case "samples.add": return addSamples(ws.id, actor);
    case "samples.remove": return removeSamples(ws.id, actor);
    case "reply.save": return saveReply(ws.id, b.reply);
    case "reply.remove": return removeReply(ws.id, z.string().uuid().parse(b.id));
    case "sizes": return saveSizes(ws.id, actor, b.sizes);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
