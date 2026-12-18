import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { completeTurn, failTurn, prepareTurn } from "@/agents/conversations";
import { streamAgent } from "@/agents/run";
import { runDebate, runTeam, synthesisMessages } from "@/agents/collab";
import { createMission } from "@/agents/missions";
import { AGENTS } from "@/agents/registry";

export const maxDuration = 300;

/**
 * Sends a message. Chat/Team/Debate stream the final answer as plain text (routing metadata in headers;
 * tool results, contributions, approvals and usage are stored on the message). Mission mode creates a
 * mission that runs on the worker and returns JSON.
 */
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "arena message", 120, 3600);
  const raw = await req.json().catch(() => { throw new AppError("BAD_JSON", "Request body must be JSON", 400); });
  const turn = await prepareTurn(ws.id, z.string().uuid().parse(params.id), raw, user.id);
  const ctx = { workspaceId: ws.id, tz: ws.timezone, userId: user.id, conversationId: turn.conversationId };

  if (turn.mode === "mission") {
    try {
      const missionId = await createMission(ws.id, user.id, { objective: turn.text, conversationId: turn.conversationId, agents: turn.missionAgents });
      await q(`UPDATE messages SET status='complete', mission_id=$2, content=$3 WHERE id=$1`, [turn.assistantMessageId, missionId,
        `**Mission created.** I'll plan this objective and the specialists will work on it on the server, even when your phone is off. Drafts and anything sensitive wait for your approval; I never spend money. Follow progress in [Missions](/missions?m=${missionId}).`]);
      return { missionId };
    } catch (e) {
      await failTurn(turn.assistantMessageId, e instanceof AppError ? e.message : "Could not create the mission");
      throw e;
    }
  }

  let messages = turn.messages;
  try {
    if (turn.mode === "team" || turn.mode === "debate") {
      const contributions = turn.mode === "team" ? await runTeam(ctx, turn.team, turn.messages, turn.context, turn.assistantMessageId) : await runDebate(ctx, turn.team, turn.messages, turn.context, turn.assistantMessageId);
      if (contributions.every((c) => c.kind === "error")) throw new AppError("TEAM_FAILED", `No specialist could answer: ${contributions.map((c) => `${AGENTS[c.agent].name}: ${c.content}`).join("; ")}`, 502);
      messages = synthesisMessages(turn.messages, contributions, turn.mode);
    }
    const { stream } = await streamAgent(ctx, { agent: turn.agent, messages, context: turn.context, purpose: turn.mode === "chat" ? "chat" : turn.mode, modelRef: turn.modelRef },
      { onDone: (r, events) => completeTurn(turn.assistantMessageId, r, events), onFail: (m, events) => failTurn(turn.assistantMessageId, m, events) });
    // Keep generating if the browser disconnects, so the reply is saved and shown on reload.
    void stream.consumeStream();
    return stream.toTextStreamResponse({
      headers: { "x-agent": turn.agent, "x-message-id": turn.assistantMessageId, "x-route-reason": encodeURIComponent(turn.route.reason), "cache-control": "no-store" },
    });
  } catch (e) {
    await failTurn(turn.assistantMessageId, e instanceof AppError ? e.message : "The agents could not start");
    throw e;
  }
});
