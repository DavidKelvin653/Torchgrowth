import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { deleteProject, getProject, saveProject } from "@/domain/commercial";

const id = (v: string) => z.string().uuid().parse(v);
export const GET = authed<{ id: string }>(async ({ req, user, params }) => getProject((await wsOf(req, user)).id, id(params.id)));
export const PUT = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = z.object({ name: z.string(), timeline: z.unknown() }).parse(await req.json().catch(() => null));
  return saveProject(ws.id, `user:${user.id}`, b, id(params.id));
});
export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  await deleteProject((await wsOf(req, user)).id, `user:${user.id}`, id(params.id));
  return { ok: true };
});
