import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { resolveReconciliation } from "@/domain/publish";

const B = z.discriminatedUnion("found", [
  z.object({ found: z.literal(true), providerPostId: z.string().max(200).optional(), permalink: z.string().max(500).optional() }),
  z.object({ found: z.literal(false), confirmDuplicateRisk: z.boolean() }),
]);

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await resolveReconciliation(ws.id, params.id, user.id, await body(req, B));
  return { ok: true };
});
