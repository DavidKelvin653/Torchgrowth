import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { archiveConversation, getConversation, renameConversation } from "@/agents/conversations";

const id = (v: string) => z.string().uuid().parse(v);
export const GET = authed<{ id: string }>(async ({ req, user, params }) => getConversation((await wsOf(req, user)).id, id(params.id)));
export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ title: z.string() }).strict());
  await renameConversation(ws.id, id(params.id), b.title);
  return { ok: true };
});
export const DELETE = authed<{ id: string }>(async ({ req, user, params }) => {
  await archiveConversation((await wsOf(req, user)).id, id(params.id));
  return { ok: true };
});
