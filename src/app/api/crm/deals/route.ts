import { authed, wsOf } from "@/lib/api";
import { createDeal } from "@/domain/customers";

export const POST = authed(async ({ req, user }) => createDeal((await wsOf(req, user)).id, `user:${user.id}`, await req.json().catch(() => null)));
