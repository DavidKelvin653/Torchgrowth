import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { DateTime } from "luxon";
import { listBots, listFindings, runBot, updateBot } from "@/domain/bots/runtime";
import { BOT_KEYS } from "@/domain/bots/types";
import { BOTS } from "@/domain/bots/registry";
import { postPerformance } from "@/domain/analytics";
import { growthIntelligence } from "@/domain/intelligence";
import { conversionStats } from "@/domain/conversions";
import { buildDailyReport } from "@/domain/reports";

/**
 * Agent tools wrap existing Torch Growth functions. Each has a validated input schema, a permission class
 * (enforced by the Guardian in application code) and returns structured, real results only.
 *   read    – reads workspace data
 *   draft   – creates content that still needs the owner's approval
 *   control – changes Torch Growth settings/automation (bots)
 *   publish – schedules or sends content to a platform
 *   spend   – would commit money (always refused: users fund and launch ads themselves)
 */
export type Permission = "read" | "draft" | "control" | "publish" | "spend";
export type ToolCtx = { workspaceId: string; tz: string; userId: string | null; agent: string; conversationId?: string | null; missionId?: string | null;
  /** Agent-to-agent delegation: 0 for the agent the owner addressed, 1 inside a consultation (which cannot consult again). */
  /** Said in the approval request, e.g. which workflow asks. */
  purpose?: string;
  /** Set only by a running workflow. The owner's birthday switch is for one workflow. */
  workflowId?: string;
  consultDepth?: number; consults?: { n: number };
  /** The independence of whoever asked. A consulted agent never does more than the one that asked it. */ ceiling?: "read" | "draft" | "ask" | "brand" };
export type ToolOk = { ok: true; data: unknown; summary: string };
export type ToolFail = { ok: false; code: string; message: string };
export type ToolResult = ToolOk | ToolFail;

export type AgentTool<I = unknown> = {
  id: string;
  title: string;
  description: string;
  input: z.ZodType<I>;
  permission: Permission;
  /** Needs the owner's explicit approval before it runs (approval request is created instead). */
  sensitive?: boolean;
  /** What a later workflow step can use from the answer (`data`). A list is written as "[]" first. */
  gives?: string[];
  /** Looked at just before the owner is asked. It makes the request exact (a day instead of "today"), or says that there is nothing to do, so nobody is asked for nothing. */
  before?(ctx: ToolCtx, input: I): Promise<{ input: I; hours?: number } | { nothing: string; data: unknown }>;
  run(ctx: ToolCtx, input: I): Promise<ToolResult>;
};

const ok = (data: unknown, summary: string): ToolOk => ({ ok: true, data, summary });

function defineTool<I>(t: AgentTool<I>): AgentTool<unknown> {
  return t as unknown as AgentTool<unknown>;
}

export const TOOLS: Record<string, AgentTool<unknown>> = {};
export function registerTool(t: AgentTool<unknown>) {
  TOOLS[t.id] = t;
}
/** Test hook. */
export function unregisterTool(id: string) {
  delete TOOLS[id];
}

const Empty = z.object({}).strict();

registerTool(defineTool({
  id: "bots_status", title: "Tracking bot status", permission: "read", input: Empty,
  description: "Lists the ten Torch tracking bots with enabled state, availability, schedule, last run and last summary.",
  async run(ctx) {
    const bots = await listBots(ctx.workspaceId);
    const avail = await Promise.all(bots.map((b) => BOTS[b.bot].availability(ctx.workspaceId).catch((e: Error) => ({ status: "error", detail: e.message }))));
    return ok(bots.map((b, i) => ({ bot: b.bot, name: BOTS[b.bot].name, purpose: BOTS[b.bot].purpose, enabled: b.enabled, availability: avail[i], intervalMinutes: b.interval_minutes, lastRunAt: b.last_run_at, lastStatus: b.last_status, lastSummary: b.last_summary })),
      `${bots.filter((b) => b.enabled).length} of ${bots.length} bots enabled`);
  },
}));

registerTool(defineTool({
  id: "bot_findings", title: "Bot findings", permission: "read",
  input: z.object({ bot: z.enum(BOT_KEYS).optional(), limit: z.number().int().min(1).max(30).default(15) }).strict(),
  description: "Open findings (opportunities, warnings, questions) produced by the tracking bots, most important first.",
  async run(ctx, i) {
    const f = await listFindings(ctx.workspaceId, { bot: i.bot, limit: i.limit });
    return ok(f.map((x) => ({ id: x.id, bot: x.bot, kind: x.kind, severity: x.severity, title: x.title, detail: x.detail, createdAt: x.created_at })), `${f.length} open finding(s)`);
  },
}));

registerTool(defineTool({
  id: "bot_run", title: "Run a tracking bot now", permission: "control",
  input: z.object({ bot: z.enum(BOT_KEYS) }).strict(),
  description: "Runs one tracking bot immediately (same daily limits, availability checks and logging as scheduled runs).",
  async run(ctx, i) {
    const r = await runBot(ctx.workspaceId, i.bot, { manual: true });
    if (r.status === "error") return { ok: false, code: "BOT_FAILED", message: r.summary };
    return ok(r, `${i.bot}: ${r.status} – ${r.summary}`);
  },
}));

registerTool(defineTool({
  id: "bot_configure", title: "Change a tracking bot's schedule", permission: "control", sensitive: true,
  input: z.object({ bot: z.enum(BOT_KEYS), enabled: z.boolean().optional(), intervalMinutes: z.number().int().min(15).max(10080).optional(), dailyRunLimit: z.number().int().min(1).max(48).optional() }).strict()
    .refine((x) => x.enabled !== undefined || x.intervalMinutes !== undefined || x.dailyRunLimit !== undefined, "Nothing to change"),
  description: "Enables/disables a tracking bot or changes its interval/daily run limit. Requires the owner's approval.",
  async run(ctx, i) {
    await updateBot(ctx.workspaceId, i.bot, ctx.userId ?? "", { enabled: i.enabled, intervalMinutes: i.intervalMinutes, dailyRunLimit: i.dailyRunLimit });
    return ok(i, `Updated ${i.bot}`);
  },
}));

registerTool(defineTool({
  id: "post_performance", title: "Post performance", permission: "read",
  input: z.object({ days: z.number().int().min(1).max(365).default(30), limit: z.number().int().min(1).max(40).default(20) }).strict(),
  description: "Real metrics of published posts (all platforms): impressions/views/reach, engagement, saves, retention. Missing values are null, never estimated.",
  async run(ctx, i) {
    const rows = (await postPerformance(ctx.workspaceId, i.days)).slice(0, i.limit);
    return ok(rows, rows.length ? `${rows.length} post(s) with metrics in the last ${i.days} days` : `No posts with metrics in the last ${i.days} days`);
  },
}));

registerTool(defineTool({
  id: "growth_intelligence", title: "Growth intelligence", permission: "read", input: Empty,
  description: "Per-platform and per-format performance, best posting windows and content angles computed from real stored metrics.",
  async run(ctx) {
    const g = await growthIntelligence(ctx.workspaceId, ctx.tz);
    return ok(g, "Growth intelligence computed from stored metrics");
  },
}));

registerTool(defineTool({
  id: "conversion_stats", title: "Conversion statistics", permission: "read",
  input: z.object({ days: z.number().int().min(1).max(365).default(30) }).strict(),
  description: "Tracked-link clicks, recorded conversions, revenue, CPA and ROAS (first-party data and synced ad results).",
  async run(ctx, i) {
    return ok(await conversionStats(ctx.workspaceId, i.days), `Conversion statistics for the last ${i.days} days`);
  },
}));

registerTool(defineTool({
  id: "daily_report", title: "Daily growth report", permission: "read",
  input: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict(),
  description: "Builds the daily growth report (real data only) for a local date (default: today in the workspace timezone).",
  async run(ctx, i) {
    const date = i.date ?? DateTime.now().setZone(ctx.tz).toISODate()!;
    return ok(await buildDailyReport(ctx.workspaceId, ctx.tz, date), `Daily report for ${date}`);
  },
}));

registerTool(defineTool({
  id: "operations_health", title: "Operations health", permission: "read", input: Empty,
  description: "Emergency-stop state, worker heartbeat, connected accounts and their token/permission status, today's API quota use and AI budget use.",
  async run(ctx) {
    const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
    const hb = await q1<{ last_seen_at: Date }>(`SELECT last_seen_at FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1`);
    const conns = await q<{ provider: string; display_name: string | null; status: string; token_expires_at: Date | null; confirmed: boolean }>(
      `SELECT provider, display_name, status, token_expires_at, confirmed_at IS NOT NULL confirmed FROM social_connections WHERE workspace_id=$1 AND status <> 'DISCONNECTED' ORDER BY provider`, [ctx.workspaceId]);
    const quota = await q<{ provider: string; units: number }>(`SELECT u.provider, SUM(u.units)::int units FROM api_quota_usage u JOIN social_connections c ON c.id=u.connection_id WHERE c.workspace_id=$1 AND u.day >= current_date - 1 GROUP BY u.provider`, [ctx.workspaceId]);
    const workerOnline = Boolean(hb && Date.now() - hb.last_seen_at.getTime() < 3 * 60_000);
    return ok({ emergencyStop: Boolean(stop?.value.stopped), workerOnline, workerLastSeen: hb?.last_seen_at ?? null, connections: conns, apiQuota: quota },
      `${stop?.value.stopped ? "EMERGENCY STOP ACTIVE · " : ""}worker ${workerOnline ? "online" : "offline"} · ${conns.length} account(s)`);
  },
}));
