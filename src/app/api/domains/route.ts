import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { addDomain, checkDomain, makePrimary, removeDomain } from "@/domain/domains";

const id = z.string().uuid();
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "domain", 60, 3600);
  const b = await body(req, z.discriminatedUnion("op", [z.object({ op: z.literal("add"), siteId: id, hostname: z.string().max(300) }).strict(), z.object({ op: z.literal("check"), id }).strict(), z.object({ op: z.literal("primary"), id }).strict(), z.object({ op: z.literal("remove"), id }).strict()]));
  switch (b.op) {
    case "add": return addDomain(ws.id, user.id, b.siteId, b.hostname);
    case "check": return checkDomain(ws.id, b.id);
    case "primary": return makePrimary(ws.id, user.id, b.id);
    case "remove": return removeDomain(ws.id, user.id, b.id);
  }
});
