import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { getConversation, listConversations } from "@/agents/conversations";
import { AGENTS, AGENT_KEYS, type AgentKey } from "@/agents/registry";
import { TOOLS } from "@/agents/tools";
import "@/agents/tools-ops";
import { StudioChoice } from "@/components/studio";
import { currentStudio } from "@/domain/studios";
import { oneLine } from "@/path/path";
import { STUDIOS } from "@/lib/studios";
import { catalogue } from "@/ai/gateway";
import { Arena, type ArenaData } from "./_arena/arena";

export const metadata = { title: "Arena" };

/** Torch Arena: the chat-first home. All data is real; nothing is generated until the owner sends a message. */
export default async function ArenaPage({ searchParams }: { searchParams: Promise<{ c?: string; ask?: string }> }) {
  const { ws, user } = await requireWs();
  const sp = await searchParams, { on, studio } = await currentStudio(user.id);
  if (on && !studio && !sp.c && !sp.ask) return <StudioChoice name={ws.name} />;
  const conversations = await listConversations(ws.id);
  const selectedId = sp.c && /^[0-9a-f-]{36}$/.test(sp.c) && conversations.some((c) => c.id === sp.c) ? sp.c : null;
  const current = selectedId ? await getConversation(ws.id, selectedId) : null;
  const providers = await q<{ label: string; enabled: boolean }>(`SELECT label, enabled FROM ai_providers WHERE workspace_id=$1 ORDER BY priority, created_at`, [ws.id]);
  const approvals = selectedId
    ? await q<{ id: string; tool: string; input: unknown; reason: string; status: string; result: unknown }>(`SELECT id, tool, input, reason, status, result FROM agent_approvals WHERE workspace_id=$1 AND conversation_id=$2`, [ws.id, selectedId])
    : [];
  const pendingTotal = await q1<{ n: number }>(`SELECT count(*)::int n FROM agent_approvals WHERE workspace_id=$1 AND status='pending' AND expires_at > now()`, [ws.id]);
  const activity = await q<{ agent: string; last_at: Date; calls: number; working: boolean }>(
    `SELECT agent, max(created_at) last_at, count(*)::int calls, bool_or(status='pending') working FROM ai_usage WHERE workspace_id=$1 AND agent IS NOT NULL AND created_at > now() - interval '24 hours' GROUP BY agent`, [ws.id]);
  const missions = await q1<{ active: number; paused: number }>(`SELECT count(*) FILTER (WHERE status IN ('planning','active'))::int active, count(*) FILTER (WHERE status='paused')::int paused FROM missions WHERE workspace_id=$1`, [ws.id]);
  const disabled = await q<{ agent: string }>(`SELECT agent FROM agent_settings WHERE workspace_id=$1 AND NOT enabled`, [ws.id]);
  const images = await q<{ id: string; original_name: string | null; kind: string; width: number | null; height: number | null }>(
    `SELECT id, original_name, kind, width, height FROM assets WHERE workspace_id=$1 AND kind IN ('image','rendered_image') AND validation_status='VALID' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 24`, [ws.id]);
  const activeMission = await q1<{ id: string; title: string; status: string; done: number; total: number }>(
    `SELECT m.id, m.title, m.status, (SELECT count(*)::int FROM mission_tasks t WHERE t.mission_id=m.id AND t.run_no=m.run_no AND t.status IN ('done','skipped')) done,
            (SELECT count(*)::int FROM mission_tasks t WHERE t.mission_id=m.id AND t.run_no=m.run_no) total
       FROM missions m WHERE m.workspace_id=$1 AND m.status IN ('planning','active','paused') ORDER BY (m.status='paused'), m.updated_at DESC LIMIT 1`, [ws.id]);
  const usage = await q1<{ tokens: number; cost: string | null; daily_token_limit: number | null; daily_cost_limit_usd: string | null }>(
    `SELECT COALESCE((SELECT sum(input_tokens + output_tokens) FROM ai_usage WHERE workspace_id=$1 AND created_at >= date_trunc('day', now())), 0)::int tokens,
            (SELECT sum(cost_usd)::text FROM ai_usage WHERE workspace_id=$1 AND created_at >= date_trunc('day', now())) cost,
            b.daily_token_limit, b.daily_cost_limit_usd::text FROM (SELECT 1) x LEFT JOIN ai_budgets b ON b.workspace_id=$1`, [ws.id]);
  const intel = await q1<{ clicks: number; conversions: number }>(
    `SELECT (SELECT count(*)::int FROM link_clicks c JOIN tracked_links l ON l.id=c.link_id WHERE l.workspace_id=$1 AND c.device <> 'bot' AND c.clicked_at > now() - interval '7 days') clicks,
            (SELECT count(*)::int FROM conversions WHERE workspace_id=$1 AND occurred_at > now() - interval '7 days') conversions`, [ws.id]);
  // The studio's own agents first; nobody is taken away.
  const first = studio ? STUDIOS[studio].agents : AGENT_KEYS, place = (k: AgentKey) => (first.includes(k) ? first.indexOf(k) : first.length + AGENT_KEYS.indexOf(k));
  const data: ArenaData = {
    activeMission: activeMission ?? null,
    usage: { tokens: usage?.tokens ?? 0, costUsd: usage?.cost ? Number(usage.cost) : 0, tokenLimit: usage?.daily_token_limit ?? null, costLimitUsd: usage?.daily_cost_limit_usd ? Number(usage.daily_cost_limit_usd) : null },
    intel: { clicks7: intel?.clicks ?? 0, conversions7: intel?.conversions ?? 0 },
    tz: ws.timezone,
    models: (await catalogue(ws.id).catch(() => [])).map((c) => ({ ref: c.ref, label: `${c.label}${c.vision ? " · images" : ""}${c.builtin ? " · built-in" : ""}`, tier: c.tier })),
    toolLabels: Object.fromEntries(Object.values(TOOLS).map((t) => [t.id, t.title])),
    workspaceName: ws.name, ask: sp.ask?.slice(0, 600) ?? null,
    aiReady: providers.some((p) => p.enabled),
    preferredProvider: providers.find((p) => p.enabled)?.label ?? null,
    conversations: conversations.map((c) => ({ id: c.id, title: c.title, updatedAt: c.updated_at.toISOString(), lastAgent: c.last_agent, messages: c.messages })),
    current: current ? {
      id: current.conversation.id, title: current.conversation.title, mode: current.conversation.mode, agent: current.conversation.agent,
      messages: current.messages.map((m) => ({ mentions: m.mentions ?? [], contributions: (m.contributions ?? []) as { agent: string; kind: string; content: string }[], id: m.id, role: m.role, agent: m.agent, content: m.content, status: m.status, error: m.error, attachments: m.attachments, toolEvents: m.tool_events,
        routeReason: m.route?.reason ?? null, model: m.model, providerLabel: m.provider_label, tokens: m.input_tokens === null ? null : (m.input_tokens ?? 0) + (m.output_tokens ?? 0), costUsd: m.cost_usd === null ? null : Number(m.cost_usd), createdAt: m.created_at.toISOString() })),
    } : null,
    approvals: approvals.map((a) => ({ id: a.id, tool: a.tool, input: a.input, reason: a.reason, status: a.status })),
    pendingApprovals: pendingTotal?.n ?? 0,
    missions: { active: missions?.active ?? 0, paused: missions?.paused ?? 0 },
    studio, path: studio === "growth" ? await oneLine({ ws: ws.id, user: user.id, tz: ws.timezone }) : null,
    agents: [...AGENT_KEYS].sort((a, b) => place(a) - place(b)).map((k) => {
      const act = activity.find((a) => a.agent === k);
      return { key: k, name: AGENTS[k].name, role: AGENTS[k].role, enabled: !disabled.some((d) => d.agent === k), lastActive: act?.last_at.toISOString() ?? null, calls24h: act?.calls ?? 0, working: Boolean(act?.working) };
    }),
    images: images.map((i) => ({ id: i.id, name: i.original_name ?? (i.kind === "rendered_image" ? "Generated graphic" : "Image"), width: i.width, height: i.height })),
  };
  return <Arena data={data} />;
}
