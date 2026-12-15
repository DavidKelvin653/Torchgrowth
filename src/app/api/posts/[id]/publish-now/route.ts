import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { q1, tx } from "@/lib/db";
import { notFound, AppError } from "@/lib/errors";
import { approvePost, schedulePost } from "@/domain/posts";
import { assertLiveAllowed } from "@/domain/guards";

// Explicit, confirmed publish. The request is executed by the worker (durable job), never from the browser.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "publish", 20, 3600);
  const b = await body(req, z.object({ confirm: z.literal(true), expectedRevisionId: z.string().uuid() }));
  return tx(async (c) => {
    const p = await q1<{ status: string; connection_id: string; latest_revision_id: string; approved_revision_id: string | null; campaign_id: string | null }>(
      `SELECT status, connection_id, latest_revision_id, approved_revision_id, campaign_id FROM posts WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [ws.id, params.id], c);
    if (!p) throw notFound("Post");
    if (p.latest_revision_id !== b.expectedRevisionId) throw new AppError("STALE_REVISION", "The post changed since you reviewed it", 409);
    await assertLiveAllowed(p.connection_id, c);
    if (p.approved_revision_id !== p.latest_revision_id) await approvePost(c, ws.id, params.id, `user:${user.id}`, b.expectedRevisionId);
    await schedulePost(c, ws.id, params.id, new Date(), `user:${user.id}`);
    return { ok: true, queued: true };
  });
});
