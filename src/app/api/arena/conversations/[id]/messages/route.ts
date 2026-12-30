import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { completeTurn, failTurn, prepareTurn } from "@/agents/conversations";
import { quickAnswer } from "@/agents/quick";
import { streamAgent } from "@/agents/run";
import { runDebate, runTeam, synthesisMessages } from "@/agents/collab";
import { createMission } from "@/agents/missions";
import { AGENTS } from "@/agents/registry";

export const maxDuration = 300;
const QUICK_REASON = "Answered straight from your records, without AI.";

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

  if (turn.external) {
    // Approved external agent answers directly (Agent Connect: HTTPS call under Guardian limits, output stored as-is).
    try {
      const { callExternal } = await import("@/agents/connect");
      const r = await callExternal(ws.id, { id: turn.external.id }, { task: turn.text, purpose: "chat", conversationId: turn.conversationId });
      const text = r.output || `${turn.external.name} accepted the task; the result will be recorded when it arrives.`;
      await q(`UPDATE messages SET status='complete', content=$2, model='external', provider_label=$3 WHERE id=$1`, [turn.assistantMessageId, text, `${turn.external.name} (external)`]);
      return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", "x-agent": `ext:${turn.external.handle}`, "x-message-id": turn.assistantMessageId, "x-route-reason": encodeURIComponent(turn.route.reason), "cache-control": "no-store" } });
    } catch (e) {
      await failTurn(turn.assistantMessageId, e instanceof AppError ? e.message : "The external agent could not answer");
      throw e;
    }
  }

  if (turn.custom) {
    // Owner-built agent (Agent Builder) answers directly: shared engine, Guardian-checked tools, budgets apply.
    try {
      const { runCustom } = await import("@/agents/custom");
      const { completeTurn: done } = await import("@/agents/conversations");
      const r = await runCustom(ctx, turn.custom.id, { messages: turn.messages, context: turn.context, trigger: "arena", modelRef: turn.modelRef });
      await done(turn.assistantMessageId, r, r.toolEvents);
      await q(`UPDATE messages SET provider_label=$2 WHERE id=$1`, [turn.assistantMessageId, `${turn.custom.name} (custom) · ${r.providerLabel}`]);
      return new Response(r.text, { headers: { "content-type": "text/plain; charset=utf-8", "x-agent": `custom:${turn.custom.handle}`, "x-message-id": turn.assistantMessageId, "x-route-reason": encodeURIComponent(turn.route.reason), "cache-control": "no-store" } });
    } catch (e) {
      await failTurn(turn.assistantMessageId, e instanceof AppError ? e.message : "The custom agent could not answer");
      throw e;
    }
  }

  // A question whose whole answer stands in the records needs no model. A chosen agent, model, mention or picture always goes to the agent.
  if (turn.mode === "chat" && turn.plain) {
    const quick = await quickAnswer(ctx, turn.text).catch(() => null);
    if (quick) {
      await completeTurn(turn.assistantMessageId, { text: quick.text, model: null, providerLabel: "From your records, without AI", usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } }, quick.events);
      await q(`UPDATE messages SET agent=$2, route=route || $3::jsonb WHERE id=$1`, [turn.assistantMessageId, quick.agent, JSON.stringify({ agent: quick.agent, reason: QUICK_REASON })]);
      return new Response(quick.text, { headers: { "content-type": "text/plain; charset=utf-8", "x-agent": quick.agent, "x-message-id": turn.assistantMessageId, "x-route-reason": encodeURIComponent(QUICK_REASON), "cache-control": "no-store" } });
    }
  }

  let messages = turn.messages;
  try {
    if (turn.mode === "team" || turn.mode === "debate") {
      const contributions = turn.mode === "team" ? await runTeam(ctx, turn.team, turn.messages, turn.context, turn.assistantMessageId, turn.externals, turn.customs) : await runDebate(ctx, turn.team, turn.messages, turn.context, turn.assistantMessageId, turn.externals, turn.customs);
      if (contributions.every((c) => c.kind === "error")) throw new AppError("TEAM_FAILED", `No specialist could answer: ${contributions.map((c) => `${c.label ?? AGENTS[c.agent as keyof typeof AGENTS]?.name ?? c.agent}: ${c.content}`).join("; ")}`, 502);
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
