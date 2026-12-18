import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { EVENT_TYPES, recordConversion } from "@/domain/conversions";

// Owner-entered conversion (e.g. a sale seen in the shop dashboard), optionally attributed to a Torch link.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ occurredAt: z.string().datetime({ offset: true }), revenue: z.number().min(0).max(1e10).nullable().default(null), currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null), linkCode: z.string().max(20).nullable().default(null), externalRef: z.string().max(120).nullable().default(null), eventType: z.enum(EVENT_TYPES).default("purchase"), campaignId: z.string().uuid().nullable().default(null) }));
  return recordConversion(ws.id, { ...b, occurredAt: new Date(b.occurredAt), source: "owner_entered" }, `user:${user.id}`);
});
