import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { createAuthorization, listAuthorizations } from "@/domain/autopublish";

export const GET = authed<{ id: string }>(async ({ req, user, params }) => ({ authorizations: await listAuthorizations((await wsOf(req, user)).id, z.string().uuid().parse(params.id)) }));
// Owner-only: grants campaign-level autonomous publishing within explicit limits. Agents have no tool for this.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "autopublish authorize", 20, 3600);
  return createAuthorization(ws.id, user.id, z.string().uuid().parse(params.id), await req.json().catch(() => null));
});
