import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { recordOwnerMetrics } from "@/domain/analytics";

const n = z.number().int().min(0).max(1_000_000_000).nullable().default(null);

// Figures the owner copies from LinkedIn's own post analytics. Stored and shown as "owner-entered".
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ impressions: n, membersReached: n, reactions: n, comments: n, reshares: n, clicks: n }));
  await recordOwnerMetrics(ws.id, params.id, user.id, b);
  return { ok: true };
});
