import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { audit } from "@/lib/audit";
import { deleteAsset, getAsset } from "@/domain/assets";

export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const a = await getAsset(ws.id, params.id);
  return { asset: { id: a.id, kind: a.kind, validation_status: a.validation_status, validation_error: a.validation_error, width: a.width, height: a.height, duration_ms: a.duration_ms } };
});

export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ rightsConfirmed: z.literal(true) }));
  const a = await getAsset(ws.id, params.id);
  await q(`UPDATE assets SET rights_confirmed=$2 WHERE id=$1`, [a.id, b.rightsConfirmed]);
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "asset.confirm_rights", entityType: "asset", entityId: a.id });
  return { ok: true };
});

export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await deleteAsset(ws.id, params.id, user.id);
  return { ok: true };
});
