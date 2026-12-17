import { authed, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { notFound } from "@/lib/errors";

export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  if (!(await q(`DELETE FROM competitors WHERE workspace_id=$1 AND id=$2 RETURNING 1`, [ws.id, params.id])).length) throw notFound("Competitor");
  return { ok: true };
});
