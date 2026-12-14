import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { tx } from "@/lib/db";
import { approvePost } from "@/domain/posts";
import { scheduleApprovedOccurrencePost } from "@/domain/campaigns";
import { assertLiveAllowed } from "@/domain/guards";
import { q1 } from "@/lib/db";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ expectedRevisionId: z.string().uuid() }));
  return tx(async (c) => {
    await approvePost(c, ws.id, params.id, `user:${user.id}`, b.expectedRevisionId);
    const occ = await q1(`SELECT 1 FROM occurrences WHERE post_id=$1`, [params.id], c);
    if (occ) {
      const p = await q1<{ connection_id: string }>(`SELECT connection_id FROM posts WHERE id=$1`, [params.id], c);
      await assertLiveAllowed(p!.connection_id, c);
      await scheduleApprovedOccurrencePost(c, ws.id, params.id, `user:${user.id}`);
      return { ok: true, scheduled: true };
    }
    return { ok: true, scheduled: false };
  });
});
