import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { startTest, stopTest } from "@/domain/page-tests";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.discriminatedUnion("op", [z.object({ op: z.literal("start"), pageId: z.string().uuid(), test: z.unknown() }).strict(), z.object({ op: z.literal("stop"), pageId: z.string().uuid() }).strict()]));
  return b.op === "start" ? startTest(ws.id, user.id, b.pageId, b.test) : stopTest(ws.id, user.id, b.pageId);
});
