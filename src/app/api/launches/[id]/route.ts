import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { launchReport, updateLaunch } from "@/domain/launches";

export const GET = authed<{ id: string }>(async ({ req, user, params }) => { const ws = await wsOf(req, user); return launchReport(ws.id, z.string().uuid().parse(params.id), ws.timezone); });
export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await updateLaunch(ws.id, `user:${user.id}`, z.string().uuid().parse(params.id), await req.json().catch(() => null));
  return { ok: true };
});
