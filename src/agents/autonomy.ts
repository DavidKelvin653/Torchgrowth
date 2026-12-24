import { z } from "zod";
import { DateTime } from "luxon";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import type { Permission } from "./tools";

/**
 * Business Autopilot levels, enforced by the Guardian (never by prompts):
 *   advisor   read only
 *   assistant + drafts; every action that changes something waits for approval
 *   operator  + routine reversible controls (the default); sensitive actions wait for approval
 *   autopilot + sensitive actions the owner pre-authorised, within a daily limit, hours and an expiry date
 *   executive + low-risk mission proposals may start by themselves, inside the same limits
 * No level can spend money, publish outside a campaign authorisation, or message people without approval.
 */
export const LEVELS = ["advisor", "assistant", "operator", "autopilot", "executive"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_INFO: Record<Level, { label: string; does: string }> = {
  advisor: { label: "Advisor", does: "Researches and recommends. Changes nothing." },
  assistant: { label: "Assistant", does: "Prepares drafts. Every action waits for you." },
  operator: { label: "Operator", does: "Runs routine, reversible work. Sensitive actions wait for you." },
  autopilot: { label: "Autopilot", does: "Also runs the actions you pre-authorise, until a date you set." },
  executive: { label: "Executive", does: "Also starts low-risk missions by itself, within your limits." },
};
/** Sensitive tools that may be pre-authorised: internal and reversible. Messages, money, offers and partner decisions are never here. */
export const GRANTABLE: Record<string, string> = { bot_configure: "Adjust tracking bot schedules", sales_close_deal: "Close deals as won or lost" };

export type Policy = { level: Level; granted_tools: string[]; max_auto_per_day: number; mission_token_cap: number; active_from: string | null; active_to: string | null; expires_at: Date | null };
const DEFAULT: Policy = { level: "operator", granted_tools: [], max_auto_per_day: 5, mission_token_cap: 60000, active_from: null, active_to: null, expires_at: null };
const higher = (l: Level) => l === "autopilot" || l === "executive";

/** The stored policy. An expired Autopilot/Executive authorisation falls back to Operator immediately. */
export async function getPolicy(workspaceId: string): Promise<Policy & { expired: boolean }> {
  const p = await q1<Policy>(`SELECT level, granted_tools, max_auto_per_day, mission_token_cap, active_from::text, active_to::text, expires_at FROM autonomy_policies WHERE workspace_id=$1`, [workspaceId]) ?? DEFAULT;
  const expired = higher(p.level) && (!p.expires_at || p.expires_at.getTime() <= Date.now());
  return expired ? { ...p, level: "operator", expired } : { ...p, expired };
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
export const PolicyInput = z.object({
  level: z.enum(LEVELS), grantedTools: z.array(z.string()).max(10).default([]), maxAutoPerDay: z.number().int().min(0).max(50).default(5), missionTokenCap: z.number().int().min(1000).max(500_000).default(60000),
  activeFrom: time.default(null), activeTo: time.default(null), days: z.number().int().min(1).max(90).default(30), confirm: z.boolean().default(false),
}).strict().refine((x) => Boolean(x.activeFrom) === Boolean(x.activeTo), "Set both hours or neither");

export async function setPolicy(workspaceId: string, userId: string, raw: unknown) {
  const b = PolicyInput.parse(raw);
  const bad = b.grantedTools.filter((t) => !(t in GRANTABLE));
  if (bad.length) throw new AppError("NOT_GRANTABLE", `These actions always need your approval: ${bad.join(", ")}`, 422);
  if (higher(b.level) && !b.confirm) throw new AppError("CONFIRM_REQUIRED", "Confirm that agents may act without asking, within these limits", 422);
  const until = higher(b.level) ? new Date(Date.now() + b.days * 86400_000) : null;
  await q(`INSERT INTO autonomy_policies(workspace_id, level, granted_tools, max_auto_per_day, mission_token_cap, active_from, active_to, expires_at, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (workspace_id) DO UPDATE SET level=$2, granted_tools=$3, max_auto_per_day=$4, mission_token_cap=$5, active_from=$6, active_to=$7, expires_at=$8, updated_by=$9, updated_at=now()`,
    [workspaceId, b.level, higher(b.level) ? b.grantedTools : [], b.maxAutoPerDay, b.missionTokenCap, b.activeFrom, b.activeTo, until, userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "autonomy.set", metadata: { level: b.level, grantedTools: b.grantedTools, maxAutoPerDay: b.maxAutoPerDay, expiresAt: until?.toISOString() ?? null } });
  return getPolicy(workspaceId);
}

/** Autopilot actions and missions started without asking in the last 24 hours. */
export async function autoUsed(workspaceId: string) {
  return (await q1<{ n: number }>(`SELECT count(*)::int n FROM audit_events WHERE workspace_id=$1 AND action='autonomy.auto_executed' AND created_at > now() - interval '24 hours'`, [workspaceId]))!.n;
}

export function withinHours(p: Pick<Policy, "active_from" | "active_to">, tz: string, now = new Date()) {
  if (!p.active_from || !p.active_to) return true;
  const t = DateTime.fromJSDate(now, { zone: tz }).toFormat("HH:mm"), a = p.active_from.slice(0, 5), b = p.active_to.slice(0, 5);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

/** Why an unattended action may not run now, or null when it may. */
export async function autoBlocked(workspaceId: string, tz: string, p: Policy, now = new Date()): Promise<string | null> {
  if (!higher(p.level)) return "Autopilot is off";
  if (!withinHours(p, tz, now)) return "Outside the hours you allowed";
  if (await autoUsed(workspaceId) >= p.max_auto_per_day) return "The daily limit for unattended actions is reached";
  return null;
}

export type Gate = { decision: "allow" | "approve" | "auto" } | { decision: "deny"; reason: string };
/** What the current level means for one tool. */
export async function gate(workspaceId: string, tz: string, tool: { id: string; permission: Permission; sensitive?: boolean }): Promise<Gate> {
  if (tool.permission === "read") return { decision: "allow" };
  const p = await getPolicy(workspaceId);
  if (p.level === "advisor") return { decision: "deny", reason: "Your agents are set to Advisor: they can recommend, not change anything (change it in Agents > Team)" };
  if (tool.sensitive) return p.granted_tools.includes(tool.id) && tool.id in GRANTABLE && !(await autoBlocked(workspaceId, tz, p)) ? { decision: "auto" } : { decision: "approve" };
  if (p.level === "assistant" && tool.permission !== "draft") return { decision: "approve" };
  return { decision: "allow" };
}
