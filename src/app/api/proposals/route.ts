import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { decideProposal, Decision } from "@/domain/proposals";
import { scan } from "@/domain/radar";

export const POST = authed(async ({ req, user }) => { const ws = await wsOf(req, user); return decideProposal(ws.id, user.id, await body(req, Decision)); });
/** Scan now instead of waiting for the next scheduled scan. */
export const PUT = authed(async ({ req, user }) => { const ws = await wsOf(req, user); await limit(user, "opportunity scan", 10, 3600); await body(req, z.object({}).strict()); return scan(ws.id); });
