import { z } from "zod";
import { DateTime } from "luxon";
import { authed, body, wsOf } from "@/lib/api";
import { q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { schedulePost } from "@/domain/posts";
import { assertLiveAllowed } from "@/domain/guards";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  // Either an absolute ISO instant, or a wall-clock time interpreted in the workspace timezone.
  const b = await body(req, z.union([z.object({ at: z.string().datetime({ offset: true }) }), z.object({ local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/) })]));
  const at = "at" in b ? new Date(b.at) : DateTime.fromISO(b.local, { zone: ws.timezone }).toJSDate();
  if (isNaN(+at)) throw new AppError("BAD_TIME", "Invalid date/time", 422);
  if (at.getTime() < Date.now() - 60_000) throw new AppError("PAST_TIME", "Choose a time in the future (use Publish now for immediate posting)", 422);
  if (at.getTime() > Date.now() + 365 * 864e5) throw new AppError("TOO_FAR", "Schedule within the next 12 months", 422);
  return tx(async (c) => {
    const p = await q1<{ connection_id: string; campaign_id: string | null }>(`SELECT connection_id, campaign_id FROM posts WHERE workspace_id=$1 AND id=$2`, [ws.id, params.id], c);
    if (!p) throw notFound("Post");
    if (p.campaign_id) throw new AppError("CAMPAIGN_POST", "Campaign posts follow the campaign schedule", 409);
    await assertLiveAllowed(p.connection_id, c);
    await schedulePost(c, ws.id, params.id, at, `user:${user.id}`);
    return { ok: true };
  });
});
