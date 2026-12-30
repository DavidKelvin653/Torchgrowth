import fs from "node:fs";
import { z } from "zod";
import type { ModelMessage, UserContent } from "ai";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { assetPath } from "@/media/storage";
import type { EngineResult } from "@/ai/engine";
import { Mention, MENTION_LIMIT, resolveMentions } from "./mentions";
import { externalMembers, routeExternal } from "./connect";
import type { ExternalMember } from "./collab";
import { customMembers, routeCustom, type CustomMember } from "./custom";
import { AGENTS, AGENT_KEYS, routeMessage, type AgentKey, type Route } from "./registry";
import type { ToolEvent } from "./run";
import { buildAgentContext, maybeQueueCompression } from "./context";
import { pickTeam } from "./collab";
import { brandContext } from "@/domain/brands";
import { dnaContext } from "./dna";

/** Torch Arena conversations: persistent, resumable, workspace-scoped. */
export const HISTORY_MESSAGES = 12;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export type ConversationRow = { id: string; title: string; mode: string; agent: string | null; summary: string | null; created_at: Date; updated_at: Date; archived_at: Date | null };
export type MessageRow = {
  id: string; role: "user" | "assistant" | "system"; agent: string | null; content: string; attachments: Attachment[]; tool_events: StoredToolEvent[]; route: Route | null;
  status: "streaming" | "complete" | "error"; error: string | null; contributions: unknown[]; mission_id: string | null; model: string | null; provider_label: string | null; input_tokens: number | null; output_tokens: number | null; cost_usd: string | null; created_at: Date;
  mentions?: { type: string; id: string; label: string }[];
};
export type Attachment = { assetId: string; name: string; kind: string; mime: string; width: number | null; height: number | null; sentToModel: boolean };
export type StoredToolEvent = { tool: string; status: string; summary?: string; error?: string; approvalId?: string; link?: string };

export const TurnInput = z.object({
  text: z.string().trim().min(1, "Type a message").max(8000),
  agent: z.union([z.literal("auto"), z.enum(AGENT_KEYS)]).default("auto"),
  attachmentIds: z.array(z.string().uuid()).max(4).default([]),
  mode: z.enum(["chat", "team", "debate", "mission"]).default("chat"),
  team: z.array(z.enum(AGENT_KEYS)).max(4).default([]),
  /** Manual model from the gateway catalogue (`providerId:modelId`); omitted = automatic routing. */
  modelRef: z.string().regex(/^[0-9a-f-]{36}:.{1,120}$/).nullable().default(null),
  /** Structured @mentions picked from the autocomplete; re-resolved and checked on the server. */
  mentions: z.array(Mention).max(MENTION_LIMIT).default([]),
}).strict();

export async function createConversation(workspaceId: string, userId: string, opts: { agent?: AgentKey | null } = {}) {
  const r = await q1<{ id: string }>(`INSERT INTO conversations(workspace_id, created_by, mode, agent) VALUES ($1,$2,$3,$4) RETURNING id`,
    [workspaceId, userId, opts.agent ? "direct" : "auto", opts.agent ?? null]);
  return r!.id;
}

export async function listConversations(workspaceId: string, limit = 50) {
  return q<ConversationRow & { last_agent: string | null; messages: number }>(
    `SELECT c.*, (SELECT agent FROM messages m WHERE m.conversation_id=c.id AND m.role='assistant' ORDER BY seq DESC LIMIT 1) last_agent,
            (SELECT count(*)::int FROM messages m WHERE m.conversation_id=c.id) messages
       FROM conversations c WHERE c.workspace_id=$1 AND c.archived_at IS NULL ORDER BY c.updated_at DESC LIMIT $2`, [workspaceId, limit]);
}

export async function getConversation(workspaceId: string, id: string) {
  const c = await q1<ConversationRow>(`SELECT * FROM conversations WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!c) throw notFound("Conversation");
  // A turn interrupted by a server restart is reported, not left "streaming" forever.
  await q(`UPDATE messages SET status='error', error='Interrupted before completion (server restarted or connection lost)' WHERE conversation_id=$1 AND status='streaming' AND created_at < now() - interval '10 minutes'`, [id]);
  const messages = await q<MessageRow>(`SELECT * FROM messages WHERE conversation_id=$1 ORDER BY seq`, [id]);
  return { conversation: c, messages };
}

export async function renameConversation(workspaceId: string, id: string, title: string) {
  const t = z.string().trim().min(1).max(120).parse(title);
  const r = await q1(`UPDATE conversations SET title=$3, updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id, t]);
  if (!r) throw notFound("Conversation");
}

export async function archiveConversation(workspaceId: string, id: string) {
  const r = await q1(`UPDATE conversations SET archived_at=now() WHERE workspace_id=$1 AND id=$2 AND archived_at IS NULL RETURNING id`, [workspaceId, id]);
  if (!r) throw notFound("Conversation");
}

/** Small, relevant workspace facts for the agent (Phase E will add retrieved memory). */
export async function workspaceContext(workspaceId: string) {
  const ws = await q1<{ name: string; timezone: string }>(`SELECT name, timezone FROM workspaces WHERE id=$1`, [workspaceId]);
  const conns = await q<{ provider: string; display_name: string | null; status: string }>(`SELECT provider, display_name, status FROM social_connections WHERE workspace_id=$1 AND status <> 'DISCONNECTED' AND provider <> 'mock' ORDER BY provider`, [workspaceId]);
  const products = await q<{ name: string; kind: string }>(`SELECT name, kind FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name LIMIT 10`, [workspaceId]);
  return [
    `Business: ${ws?.name ?? "unknown"} (timezone ${ws?.timezone ?? "UTC"}). Today: ${new Date().toISOString().slice(0, 10)}.`,
    `Connected accounts: ${conns.length ? conns.map((c) => `${c.provider}${c.display_name ? ` (${c.display_name})` : ""}${c.status !== "ACTIVE" ? ` [${c.status}]` : ""}`).join(", ") : "none"}.`,
    `Products: ${products.length ? products.map((p) => `${p.name} (${p.kind})`).join(", ") : "none recorded"}.`,
    await brandContext(workspaceId),
    await dnaContext(workspaceId),
  ].filter(Boolean).join("\n");
}

async function loadAttachments(workspaceId: string, ids: string[]) {
  const out: { meta: Attachment; data?: Buffer }[] = [];
  for (const id of ids) {
    const a = await q1<{ id: string; original_name: string | null; kind: string; mime: string; width: number | null; height: number | null; byte_size: string; storage_key: string }>(
      `SELECT id, original_name, kind, mime, width, height, byte_size, storage_key FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL AND validation_status='VALID'`, [workspaceId, id]);
    if (!a) throw new AppError("ATTACHMENT_INVALID", "An attachment is missing or not ready", 422);
    const image = a.kind.includes("image") && Number(a.byte_size) <= MAX_IMAGE_BYTES && ["image/png", "image/jpeg", "image/webp"].includes(a.mime);
    out.push({ meta: { assetId: a.id, name: a.original_name ?? a.kind, kind: a.kind, mime: a.mime, width: a.width, height: a.height, sentToModel: image }, data: image ? await fs.promises.readFile(assetPath(a.storage_key)) : undefined });
  }
  return out;
}

const describeAttachment = (a: Attachment) => `[attached ${a.kind.replace("rendered_", "generated ")} "${a.name}"${a.width ? ` ${a.width}×${a.height}` : ""}, asset ${a.assetId}]`;

/** Earlier turns as model messages. Assistant turns are attributed to their agent; failed turns are skipped. */
function historyMessages(rows: MessageRow[]): ModelMessage[] {
  return rows.filter((m) => m.status === "complete" && m.role !== "system" && m.content.trim()).map((m) => {
    const att = m.attachments.length ? `\n${m.attachments.map(describeAttachment).join("\n")}` : "";
    return m.role === "user" ? { role: "user" as const, content: m.content + att } : { role: "assistant" as const, content: `${m.agent ? `(${AGENTS[m.agent as AgentKey]?.name ?? m.agent}) ` : ""}${m.content}` };
  });
}

export type PreparedTurn = { conversationId: string; userMessageId: string; assistantMessageId: string; agent: AgentKey; route: Route; messages: ModelMessage[]; context: string; mode: "chat" | "team" | "debate" | "mission"; team: AgentKey[]; /** Nothing was chosen or added: only words. */ plain: boolean; text: string; modelRef: string | null; missionAgents: AgentKey[];
  /** Approved external agents: one answering directly, or members contributing in Team/Debate. */
  external: ExternalMember | null; externals: ExternalMember[];
  /** Owner-built agents (Agent Builder): one answering directly, or members contributing in Team/Debate. */
  custom: CustomMember | null; customs: CustomMember[] };

/**
 * Records the user's message, chooses the agent (owner choice or deterministic routing), opens a
 * "streaming" assistant message and builds the model input from recent history.
 */
export async function prepareTurn(workspaceId: string, conversationId: string, raw: unknown, userId = ""): Promise<PreparedTurn> {
  const input = TurnInput.parse(raw);
  // @mentions: resolved inside this brand; unavailable ones refuse the whole message before anything is stored.
  const resolved = input.mentions.length ? await resolveMentions({ workspaceId, userId }, input.mentions) : null;
  let externals: ExternalMember[] = resolved?.externals.length ? await externalMembers(workspaceId, resolved.externals) : [];
  let external: ExternalMember | null = null;
  let customs: CustomMember[] = resolved?.customs.length ? await customMembers(workspaceId, resolved.customs) : [];
  let custom: CustomMember | null = null;
  if (resolved) {
    const specialists = resolved.agents.filter((a) => a !== "commander");
    const guests = externals.length + customs.length;
    if (input.mode === "chat" && customs.length === 1 && !externals.length && !resolved.agents.length) { custom = customs[0]!; customs = []; }
    else if (input.mode === "chat" && guests && (resolved.agents.length || guests > 1)) { input.mode = "team"; input.team = specialists; }
    if (input.mode === "team" || input.mode === "debate") customs = await customMembers(workspaceId, customs.map((c) => c.id), input.mode);
    if (input.mode === "chat" && externals.length === 1 && !customs.length && !custom && !resolved.agents.length) { external = externals[0]!; externals = []; }
    if (input.mode === "chat" && resolved.agents.length === 1) input.agent = resolved.agents[0]!;
    else if (input.mode === "chat" && specialists.length >= 2) { input.mode = "team"; input.team = specialists; }
    else if (input.mode === "chat" && resolved.agents.length > 1) input.agent = specialists[0] ?? "commander";
    else if (input.mode === "team" || input.mode === "debate") { if (specialists.length) input.team = specialists; }
    if (!input.modelRef && resolved.modelRef) input.modelRef = resolved.modelRef;
  }
  const { conversation, messages } = await getConversation(workspaceId, conversationId);
  if (conversation.archived_at) throw new AppError("CONVERSATION_ARCHIVED", "This conversation is archived", 409);
  if (messages.some((m) => m.status === "streaming")) throw new AppError("TURN_IN_PROGRESS", "An agent is still answering in this conversation", 409);
  const attachments = await loadAttachments(workspaceId, input.attachmentIds);
  const auto = routeMessage(input.text);
  const collab = input.mode === "team" || input.mode === "debate";
  const team = collab ? pickTeam(input.text, input.team, input.mode as "team" | "debate") : [];
  let agent: AgentKey = input.agent !== "auto" ? input.agent : conversation.mode === "direct" && conversation.agent ? (conversation.agent as AgentKey) : auto.agent;
  let route: Route = input.agent !== "auto" || (conversation.mode === "direct" && conversation.agent) ? { agent, score: 0, reason: `You chose ${AGENTS[agent].name}.`, alternatives: [] } : auto;
  // Capability-aware routing may hand an unaddressed request to an approved external agent.
  if (!external && !custom && input.mode === "chat" && input.agent === "auto" && !(conversation.mode === "direct" && conversation.agent) && !resolved?.items.length) {
    const cu = await routeCustom(workspaceId, input.text);
    const ex = await routeExternal(workspaceId, input.text);
    if (cu && cu.score > auto.score && (!ex || cu.score >= ex.score)) custom = cu.member;
    else if (ex && ex.score > auto.score) { const m = (await externalMembers(workspaceId, [ex.id]))[0]; if (m) external = m; }
  }
  if (external) route = { agent, score: 0, reason: `External agent ${external.name} (via Agent Connect).`, alternatives: [] };
  if (custom) route = { agent, score: 0, reason: `Custom agent ${custom.name} (@${custom.handle}, Agent Builder).`, alternatives: [] };
  if (collab) {
    agent = "commander";
    route = { agent, score: 0, reason: `${input.mode === "team" ? "Team Arena" : "Debate Arena"}: ${[...team.map((a) => AGENTS[a].name), ...externals.map((x) => `${x.name} (external)`), ...customs.map((x) => `${x.name} (custom)`)].join(", ")}; Commander ${input.mode === "team" ? "synthesises" : "judges"}.`, alternatives: team };
  } else if (input.mode === "mission") {
    agent = "commander";
    route = { agent, score: 0, reason: "Mission Mode: Commander plans and runs this objective on the server.", alternatives: [] };
  }

  const ids = await tx(async (c) => {
    const u = await q1<{ id: string }>(`INSERT INTO messages(conversation_id, workspace_id, role, content, attachments, mentions) VALUES ($1,$2,'user',$3,$4,$5) RETURNING id`,
      [conversationId, workspaceId, input.text, JSON.stringify(attachments.map((a) => a.meta)), JSON.stringify((resolved?.items ?? []).map((i) => ({ type: i.type, id: i.id, label: i.label })))], c);
    const a = await q1<{ id: string }>(`INSERT INTO messages(conversation_id, workspace_id, role, agent, status, route) VALUES ($1,$2,'assistant',$3,'streaming',$4) RETURNING id`,
      [conversationId, workspaceId, external ? `ext:${external.handle}` : custom ? `custom:${custom.handle}` : agent, JSON.stringify(route)], c);
    await q(`UPDATE conversations SET updated_at=now(), title=CASE WHEN title='New conversation' THEN $3 ELSE title END WHERE id=$1 AND workspace_id=$2`,
      [conversationId, workspaceId, input.text.replace(/\s+/g, " ").slice(0, 80)], c);
    return { u: u!.id, a: a!.id };
  });

  const current: UserContent = [{ type: "text", text: input.text + (attachments.some((a) => !a.meta.sentToModel) ? `\n${attachments.filter((a) => !a.meta.sentToModel).map((a) => describeAttachment(a.meta)).join("\n")}` : "") }];
  for (const a of attachments) if (a.data) current.push({ type: "image", image: a.data, mediaType: a.meta.mime });
  return {
    conversationId, userMessageId: ids.u, assistantMessageId: ids.a, agent, route, mode: input.mode, team, text: input.text, modelRef: input.modelRef,
    plain: input.agent === "auto" && conversation.mode !== "direct" && !custom && !external && !resolved?.items.length && !attachments.length && !input.modelRef,
    missionAgents: (resolved?.agents ?? []).filter((a) => a !== "commander"), external, externals, custom, customs,
    messages: [...historyMessages(messages.slice(-HISTORY_MESSAGES)), { role: "user", content: current }],
    context: [(await buildAgentContext(workspaceId, input.text, conversationId)).context, resolved?.references ?? ""].filter(Boolean).join("\n\n"),
  };
}

export function storedEvents(events: ToolEvent[]): StoredToolEvent[] {
  const linkOf = (d: unknown) => {
    const x = (d ?? {}) as { url?: unknown; previewUrl?: unknown };
    const l = typeof x.url === "string" ? x.url : typeof x.previewUrl === "string" ? x.previewUrl : undefined;
    return l && /^\/(posts|api\/assets)\/[0-9a-f-]{36}(\/file)?$/.test(l) ? l : undefined; // internal links only
  };
  return events.map((e) => ({ tool: e.tool, status: e.outcome.status,
    ...(e.outcome.status === "ok" ? { summary: e.outcome.result.summary, link: linkOf(e.outcome.result.data) } : e.outcome.status === "needs_approval" ? { approvalId: e.outcome.approvalId, summary: e.outcome.message } : { error: e.outcome.error }) }));
}

export async function completeTurn(messageId: string, r: Pick<EngineResult, "text" | "providerLabel" | "usage"> & { model: string | null }, events: ToolEvent[]) {
  const m = await q1<{ workspace_id: string; conversation_id: string }>(`SELECT workspace_id, conversation_id FROM messages WHERE id=$1`, [messageId]);
  await q(`UPDATE messages SET status='complete', content=$2, tool_events=$3, model=$4, provider_label=$5, input_tokens=$6, output_tokens=$7, cost_usd=$8 WHERE id=$1`,
    [messageId, r.text.slice(0, 60000) || "(no text returned)", JSON.stringify(storedEvents(events)), r.model, r.providerLabel, r.usage.inputTokens, r.usage.outputTokens, r.usage.costUsd]);
  if (m) await maybeQueueCompression(m.workspace_id, m.conversation_id);
}

export async function failTurn(messageId: string, error: string, events: ToolEvent[] = []) {
  await q(`UPDATE messages SET status='error', error=$2, tool_events=$3 WHERE id=$1 AND status='streaming'`, [messageId, error.slice(0, 1000), JSON.stringify(storedEvents(events))]);
}
