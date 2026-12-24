import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { AccountInput, connectAccount, disconnectAccount } from "@/payments/payments";

/** Decides where customers' money goes, so only the brand's owner (roles.ts). */
export const POST = authed(async ({ req, user }) => { const ws = await wsOf(req, user); await limit(user, "payment_account", 10, 3600); return connectAccount(ws.id, user.id, await body(req, AccountInput)); });
export const DELETE = authed(async ({ req, user }) => { const ws = await wsOf(req, user); await disconnectAccount(ws.id, user.id, (await body(req, z.object({ mode: z.enum(["test", "live"]) }).strict())).mode); return { ok: true }; });
