import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { completeTurn, failTurn, prepareTurn } from "@/agents/conversations";
import { streamAgent } from "@/agents/run";

export const maxDuration = 300;

/**
 * Sends a message and streams the agent's reply as plain text. Routing metadata travels in headers;
 * tool results, approvals and usage are stored on the message and fetched when the stream ends.
 */
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "arena message", 120, 3600);
  const raw = await req.json().catch(() => { throw new AppError("BAD_JSON", "Request body must be JSON", 400); });
  const turn = await prepareTurn(ws.id, z.string().uuid().parse(params.id), raw);
  let stream;
  try {
    ({ stream } = await streamAgent(
      { workspaceId: ws.id, tz: ws.timezone, userId: user.id, conversationId: turn.conversationId },
      { agent: turn.agent, messages: turn.messages, context: turn.context },
      { onDone: (r, events) => completeTurn(turn.assistantMessageId, r, events), onFail: (m, events) => failTurn(turn.assistantMessageId, m, events) },
    ));
  } catch (e) {
    await failTurn(turn.assistantMessageId, e instanceof AppError ? e.message : "The agent could not start");
    throw e;
  }
  // Keep generating if the browser disconnects, so the reply is saved and shown on reload.
  void stream.consumeStream();
  return stream.toTextStreamResponse({
    headers: { "x-agent": turn.agent, "x-message-id": turn.assistantMessageId, "x-route-reason": encodeURIComponent(turn.route.reason), "cache-control": "no-store" },
  });
});
