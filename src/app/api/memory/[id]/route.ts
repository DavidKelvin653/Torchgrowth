import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { forgetMemory, updateMemory } from "@/agents/memory";

const id = (v: string) => z.string().uuid().parse(v);
export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await updateMemory(ws.id, id(params.id), await body(req, z.object({ pinned: z.boolean().optional(), importance: z.number().int().min(1).max(5).optional() }).strict()));
  return { ok: true };
});
export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  await forgetMemory((await wsOf(req, user)).id, id(params.id));
  return { ok: true };
});
