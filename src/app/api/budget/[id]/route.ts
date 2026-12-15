import { authed, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { notFound } from "@/lib/errors";

export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const r = await q(`DELETE FROM ad_budget_plans WHERE workspace_id=$1 AND id=$2 RETURNING 1`, [ws.id, params.id]);
  if (!r.length) throw notFound("Budget plan");
  return { ok: true };
});
