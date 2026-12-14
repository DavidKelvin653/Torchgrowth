import { authed, wsOf } from "@/lib/api";
import { q } from "@/lib/db";

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await q(`UPDATE notifications SET read_at=now() WHERE workspace_id=$1 AND read_at IS NULL`, [ws.id]);
  return { ok: true };
});
