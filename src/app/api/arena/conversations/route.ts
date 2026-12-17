import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { createConversation, listConversations } from "@/agents/conversations";
import { AGENT_KEYS } from "@/agents/registry";

export const GET = authed(async ({ req, user }) => ({ conversations: await listConversations((await wsOf(req, user)).id) }));
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "new conversation", 120, 3600);
  const b = await body(req, z.object({ agent: z.enum(AGENT_KEYS).nullable().optional() }).strict());
  return { id: await createConversation(ws.id, user.id, { agent: b.agent ?? null }) };
});
