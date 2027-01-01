import { createHash } from "node:crypto";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { log as logLine } from "@/lib/log";
import { standingYes } from "@/domain/birthday-switch";
import { AGENTS, type AgentKey } from "./registry";
import { TOOLS, type ToolCtx, type ToolResult } from "./tools";
import { gate } from "./autonomy";
import { findTool } from "./custom-tools";
import { learnDecision, MEMORY_TOOL } from "./own-memory";
import "./tools-ops"; // registers the Phase C operational tools

/**
 * Guardian: deterministic authorization for every agent tool call. AI instructions are never the
 * enforcement mechanism; this module is. Order of checks:
 *  1. known agent, enabled for the workspace; known tool in that agent's allow-list
 *  2. input validated against the tool's schema
 *  3. "spend" is always refused (owners create and fund ads themselves)
 *  4. emergency stop / inactive workspace block control and publish actions
 *  5. rate limits (per workspace and per run)
 *  6. autonomy level (Advisor … Executive) decides: allow, ask the owner, run under a pre-authorisation, or refuse
 *  7. sensitive tools → approval request (one open request per identical action)
 * Every call, allowed or not, is logged in agent_tool_calls.
 */
export const LIMITS = { perWorkspacePer10Min: 60, perRun: 8 } as const;

export type ExecOutcome =
  | { status: "ok"; result: ToolResult & { ok: true } }
  | { status: "error"; error: string }
  | { status: "denied" | "invalid" | "unavailable"; error: string }
  | { status: "needs_approval"; approvalId: string; message: string };

export const actionHash = (workspaceId: string, agent: string, tool: string, input: unknown) =>
  createHash("sha256").update(JSON.stringify([workspaceId, agent, tool, canonical(input)])).digest("hex");

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
}

async function log(ctx: ToolCtx, tool: string, input: unknown, status: string, result: unknown, error: string | null, ms: number, approvalId: string | null = null) {
  await q(`INSERT INTO agent_tool_calls(workspace_id, agent, tool, input, status, result, error, approval_id, conversation_id, mission_id, duration_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [ctx.workspaceId, ctx.agent, tool, JSON.stringify(input ?? null), status, result === undefined ? null : JSON.stringify(result), error, approvalId, ctx.conversationId ?? null, ctx.missionId ?? null, ms]);
}

/** What the owner allows one custom agent. It only narrows the brand's autonomy level, never widens it. */
export type AgentAutonomy = "read" | "draft" | "ask" | "brand";
const RANK: AgentAutonomy[] = ["read", "draft", "ask", "brand"];
export const narrower = (a?: AgentAutonomy, b?: AgentAutonomy): AgentAutonomy => RANK[Math.min(RANK.indexOf(a ?? "brand"), RANK.indexOf(b ?? "brand"))]!;
/** Native agents from the registry; custom agents (`custom:<id>`) from their current version, in this brand only. */
export async function resolveAgent(workspaceId: string, key: string): Promise<{ name: string; tools: string[]; autonomy?: AgentAutonomy; dailyCalls?: number | null } | null> {
  const native = AGENTS[key as AgentKey];
  if (native) return { name: native.name, tools: native.tools };
  const m = /^custom:([0-9a-f-]{36})$/.exec(key);
  if (!m) return null;
  const a = await q1<{ name: string; status: string; memory_on: boolean; config: { tools?: string[]; autonomy?: AgentAutonomy; budget?: { dailyToolCalls?: number | null } } }>(`SELECT a.name, a.status, a.memory_on, v.config FROM custom_agents a JOIN custom_agent_versions v ON v.agent_id=a.id AND v.version=a.current_version WHERE a.workspace_id=$1 AND a.id=$2`, [workspaceId, m[1]]);
  if (!a || a.status === "archived") return null;
  const allowed = await (await import("./custom-catalogue")).allowedFor(workspaceId);
  return { name: a.name, tools: [...(a.config.tools ?? []).filter((t) => allowed.includes(t)), ...(a.memory_on ? [MEMORY_TOOL] : [])], autonomy: a.config.autonomy, dailyCalls: a.config.budget?.dailyToolCalls };
}

async function preconditions(ctx: ToolCtx, toolId: string): Promise<string | null> {
  const agent = await resolveAgent(ctx.workspaceId, ctx.agent);
  if (!agent) return `Unknown agent "${ctx.agent}"`;
  const setting = await q1<{ enabled: boolean }>(`SELECT enabled FROM agent_settings WHERE workspace_id=$1 AND agent=$2`, [ctx.workspaceId, ctx.agent]);
  if (setting && !setting.enabled) return `${agent.name} is switched off for this workspace`;
  const tool = await findTool(ctx.workspaceId, toolId);
  if (!tool) return `Unknown tool "${toolId}"`;
  if (!agent.tools.includes(toolId)) return `${agent.name} is not permitted to use ${tool.title}`;
  if (tool.permission === "spend") return "Agents can never spend money or launch paid campaigns. Create and fund ads yourself in the ad platform.";
  const may = narrower(agent.autonomy, ctx.ceiling);
  if (may !== agent.autonomy && ((may === "read" && tool.permission !== "read") || (may === "draft" && !["read", "draft"].includes(tool.permission)))) return `${agent.name} was asked by an agent that may only ${may === "read" ? "read" : "read and prepare drafts"}`;
  if ((agent.autonomy === "read" && tool.permission !== "read") || (agent.autonomy === "draft" && !["read", "draft"].includes(tool.permission))) return `${agent.name} may only ${agent.autonomy === "read" ? "read" : "read and prepare drafts"} (change it in Agent Builder)`;
  if (agent.dailyCalls != null) {
    const used = (await q1<{ n: number }>(`SELECT count(*)::int n FROM agent_tool_calls WHERE workspace_id=$1 AND agent=$2 AND status NOT IN ('denied','invalid') AND created_at > now() - interval '24 hours'`, [ctx.workspaceId, ctx.agent]))!.n;
    if (used >= agent.dailyCalls) return `${agent.name} reached its limit of ${agent.dailyCalls} tool uses in 24 hours`;
  }
  if (tool.permission === "control" || tool.permission === "publish") {
    const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
    if (stop?.value.stopped) return "Emergency stop is active: agents cannot change automation or publish";
    const ws = await q1<{ status: string }>(`SELECT status FROM workspaces WHERE id=$1`, [ctx.workspaceId]);
    if (ws?.status !== "ACTIVE") return "Workspace is not active";
  }
  if (tool.permission !== "read") {
    const lim = (await q1<{ daily_action_limit: number }>(`SELECT daily_action_limit FROM agent_settings WHERE workspace_id=$1 AND agent=$2`, [ctx.workspaceId, ctx.agent]))?.daily_action_limit ?? 30;
    const acted = await q1<{ n: number }>(`SELECT count(*)::int n FROM agent_tool_calls t WHERE t.workspace_id=$1 AND t.agent=$2 AND t.status IN ('ok','needs_approval') AND (t.tool = ANY($3) OR t.tool IN (SELECT handle FROM custom_tools WHERE workspace_id=$1 AND config->>'effect'='change')) AND t.created_at > now() - interval '24 hours'`,
      [ctx.workspaceId, ctx.agent, Object.values(TOOLS).filter((t) => t.permission !== "read" && t.id !== MEMORY_TOOL).map((t) => t.id)]);
    if ((acted?.n ?? 0) >= lim) return `${agent.name} reached its limit of ${lim} actions in 24 hours (change it in AI Engine settings)`;
  }
  const recent = await q1<{ n: number }>(`SELECT count(*)::int n FROM agent_tool_calls WHERE workspace_id=$1 AND created_at > now() - interval '10 minutes'`, [ctx.workspaceId]);
  if ((recent?.n ?? 0) >= LIMITS.perWorkspacePer10Min) return "Agent tool-call rate limit reached; try again in a few minutes";
  return null;
}

/** The single entry point through which agents act. */
export async function executeTool(ctx: ToolCtx, toolId: string, rawInput: unknown, run: { calls: number } = { calls: 0 }): Promise<ExecOutcome> {
  const started = Date.now();
  run.calls++;
  if (run.calls > LIMITS.perRun) {
    await log(ctx, toolId, rawInput, "denied", undefined, "Per-run tool-call limit", 0);
    return { status: "denied", error: `Tool-call limit for one response (${LIMITS.perRun}) reached` };
  }
  const denied = await preconditions(ctx, toolId);
  if (denied) {
    await log(ctx, toolId, rawInput, "denied", undefined, denied, Date.now() - started);
    return { status: "denied", error: denied };
  }
  const tool = (await findTool(ctx.workspaceId, toolId))!;
  if (!tool) return { status: "unavailable", error: "This tool was just switched off" };
  const parsed = tool.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
    await log(ctx, toolId, rawInput, "invalid", undefined, msg, Date.now() - started);
    return { status: "invalid", error: msg };
  }
  let g = await gate(ctx.workspaceId, ctx.tz, tool);
  if (g.decision !== "deny" && g.decision !== "approve" && !["read", "draft"].includes(tool.permission) && narrower((await resolveAgent(ctx.workspaceId, ctx.agent))?.autonomy, ctx.ceiling) === "ask") g = { decision: "approve" };
  if (g.decision === "deny") {
    await log(ctx, toolId, parsed.data, "denied", undefined, g.reason, Date.now() - started);
    return { status: "denied", error: g.reason };
  }
  let hours = 168; const asked = parsed.data;
  if (tool.before) try {
    const b = await tool.before(ctx, parsed.data);
    if ("nothing" in b) { await log(ctx, toolId, parsed.data, "ok", { summary: b.nothing }, null, Date.now() - started); return { status: "ok", result: { ok: true, data: b.data, summary: b.nothing } }; }
    parsed.data = tool.input.parse(b.input); hours = Math.min(b.hours ?? 168, 168);
  } catch (e) { const msg = (e as Error).message.slice(0, 500); await log(ctx, toolId, parsed.data, "error", undefined, msg, Date.now() - started); return { status: "error", error: msg }; }
  if (g.decision === "auto") {
    await audit({ workspaceId: ctx.workspaceId, actor: `agent:${ctx.agent}`, action: "autonomy.auto_executed", entityType: "tool", entityId: toolId });
    return runChecked(ctx, toolId, parsed.data, started);
  }
  if (g.decision === "approve") {
    const owner = await standingYes(ctx, toolId, asked);
    if (owner) {
      await audit({ workspaceId: ctx.workspaceId, actor: `agent:${ctx.agent}`, action: "birthday_switch.sent", entityType: "workflow", entityId: ctx.workflowId });
      return runChecked({ ...ctx, userId: owner }, toolId, parsed.data, started);
    }
    const hash = actionHash(ctx.workspaceId, ctx.agent, toolId, parsed.data);
    const existing = await q1<{ id: string }>(`SELECT id FROM agent_approvals WHERE workspace_id=$1 AND input_hash=$2 AND status IN ('pending','approved')`, [ctx.workspaceId, hash]);
    const id = existing?.id ?? (await q1<{ id: string }>(
      `INSERT INTO agent_approvals(workspace_id, agent, tool, input, input_hash, reason, conversation_id, mission_id, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(hours => $9))
       ON CONFLICT (workspace_id, input_hash) WHERE status IN ('pending','approved') DO UPDATE SET reason=EXCLUDED.reason RETURNING id`,
      [ctx.workspaceId, ctx.agent, toolId, JSON.stringify(parsed.data), hash, `${(await resolveAgent(ctx.workspaceId, ctx.agent))?.name ?? ctx.agent} wants to: ${tool.title}${ctx.purpose ? ` (${ctx.purpose})` : ""}`, ctx.conversationId ?? null, ctx.missionId ?? null, hours]))!.id;
    await log(ctx, toolId, parsed.data, "needs_approval", undefined, null, Date.now() - started, id);
    return { status: "needs_approval", approvalId: id, message: `Approval requested from the owner (${tool.title}). It has not been done.` };
  }
  return runChecked(ctx, toolId, parsed.data, started);
}

async function runChecked(ctx: ToolCtx, toolId: string, input: unknown, started: number, approvalId: string | null = null): Promise<ExecOutcome> {
  const tool = await findTool(ctx.workspaceId, toolId);
  if (!tool) return { status: "unavailable", error: "This tool was just switched off" };
  try {
    const r = await tool.run(ctx, input);
    if (!r.ok) {
      const unavailable = /NOT_CONFIGURED|UNAVAILABLE|NEEDS_CONNECTION/.test(r.code);
      await log(ctx, toolId, input, unavailable ? "unavailable" : "error", r, r.message, Date.now() - started, approvalId);
      return { status: unavailable ? "unavailable" : "error", error: r.message };
    }
    await log(ctx, toolId, input, "ok", { summary: r.summary }, null, Date.now() - started, approvalId);
    return { status: "ok", result: r };
  } catch (e) {
    const msg = e instanceof AppError ? `${e.code}: ${e.message}` : (e as Error).message;
    await log(ctx, toolId, input, "error", undefined, msg.slice(0, 500), Date.now() - started, approvalId);
    return { status: "error", error: msg.slice(0, 500) };
  }
}

/**
 * Owner decision on an approval request. Approve runs the exact approved input once (atomic claim prevents
 * double execution); all Guardian checks except the approval itself are re-applied at execution time.
 */
export async function decideApproval(workspaceId: string, userId: string, approvalId: string, decision: "approve" | "reject", tz: string) {
  if (decision === "reject") {
    const r = await q1<{ agent: string; tool: string; input: unknown }>(`UPDATE agent_approvals SET status='rejected', decided_at=now(), decided_by=$3 WHERE workspace_id=$1 AND id=$2 AND status='pending' RETURNING agent, tool, input`, [workspaceId, approvalId, userId]);
    if (!r) throw new AppError("APPROVAL_NOT_PENDING", "This request is no longer pending", 409);
    await learnDecision(workspaceId, r.agent, approvalId, (await findTool(workspaceId, r.tool))?.title ?? r.tool, r.input, false);
    await tellWorkflow(approvalId, null);
    await audit({ workspaceId, actor: `user:${userId}`, action: "agent_approval.rejected", entityType: "agent_approval", entityId: approvalId });
    return { status: "rejected" as const };
  }
  const a = await tx(async (c) => {
    const row = await q1<{ agent: string; tool: string; input: unknown; conversation_id: string | null; mission_id: string | null; expires_at: Date }>(
      `UPDATE agent_approvals SET status='approved', decided_at=now(), decided_by=$3 WHERE workspace_id=$1 AND id=$2 AND status='pending' AND expires_at > now()
       RETURNING agent, tool, input, conversation_id, mission_id, expires_at`, [workspaceId, approvalId, userId], c);
    return row;
  });
  if (!a) throw new AppError("APPROVAL_NOT_PENDING", "This request is no longer pending (already decided or expired)", 409);
  await audit({ workspaceId, actor: `user:${userId}`, action: "agent_approval.approved", entityType: "agent_approval", entityId: approvalId, metadata: { agent: a.agent, tool: a.tool } });
  await learnDecision(workspaceId, a.agent, approvalId, (await findTool(workspaceId, a.tool))?.title ?? a.tool, a.input, true);
  const ctx: ToolCtx = { workspaceId, tz, userId, agent: a.agent, conversationId: a.conversation_id, missionId: a.mission_id };
  const denied = await preconditions(ctx, a.tool);
  const out: ExecOutcome = denied ? { status: "denied", error: denied } : await runChecked(ctx, a.tool, a.input, Date.now(), approvalId);
  await q(`UPDATE agent_approvals SET status=$3, result=$4 WHERE id=$1 AND workspace_id=$2`,
    [approvalId, workspaceId, out.status === "ok" ? "executed" : "failed", JSON.stringify(out.status === "ok" ? { summary: out.result.summary } : { error: "error" in out ? out.error : out.status })]);
  await tellWorkflow(approvalId, out);
  return out;
}
/** A workflow that waits for this approval goes on. It would notice by itself within a minute, so a problem here never undoes the decision. */
async function tellWorkflow(approvalId: string, out: ExecOutcome | null) {
  try { if (await q1(`SELECT 1 FROM workflow_steps WHERE approval_id=$1 LIMIT 1`, [approvalId])) await (await import("@/workflows/run")).onApproval(approvalId, out); } catch (e) { logLine("warn", "workflow not told about an approval", { approvalId, err: (e as Error).message }); }
}

export async function listApprovals(workspaceId: string, status: "pending" | "all" = "pending") {
  await q(`UPDATE agent_approvals SET status='expired' WHERE workspace_id=$1 AND status='pending' AND expires_at <= now()`, [workspaceId]);
  return q<{ id: string; agent: string; tool: string; input: unknown; reason: string; status: string; requested_at: Date; decided_at: Date | null; result: unknown; conversation_id: string | null }>(
    `SELECT id, agent, tool, input, reason, status, requested_at, decided_at, result, conversation_id FROM agent_approvals WHERE workspace_id=$1 AND ($2 = 'all' OR status='pending') ORDER BY requested_at DESC LIMIT 100`, [workspaceId, status]);
}
