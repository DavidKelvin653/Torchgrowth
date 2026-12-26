import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { AGENTS, type AgentKey } from "./registry";
import { createMission, missionAction, SPECIALISTS } from "./missions";
import { customMembers } from "./custom";

/**
 * Departments: agents that share one goal, notes, a budget and reports. A department owns one repeating mission and may get single
 * tasks, so planning, limits, approvals and recovery are those of missions. A department gives no agent a tool it does not have.
 */
const MAX = 8;
/** Ready-made departments. They use agents that exist, so nothing is made twice. */
export const TEMPLATES: { id: string; name: string; icon: string; goal: string; measures: string[]; members: AgentKey[] }[] = [
  { id: "marketing", name: "Marketing", icon: "📣", goal: "Bring more people to our products with useful posts, and learn from the numbers what works.", measures: ["Visits and clicks compared with last week"], members: ["scout", "creative", "publisher", "tracker", "seo"] },
  { id: "sales", name: "Sales", icon: "🤝", goal: "Follow up every serious customer and open quote, so that no sale is lost because nobody answered.", measures: ["Open quotes that were followed up", "Deals won"], members: ["sales", "crm", "whatsapp", "mail"] },
  { id: "service", name: "Customer service", icon: "💬", goal: "Give every customer a clear answer quickly, and find out what customers complain about most.", measures: ["Customers still waiting for an answer"], members: ["support", "whatsapp", "crm"] },
  { id: "finance", name: "Finance", icon: "💰", goal: "Show where the business earns and loses money, and name the one thing to fix first.", measures: ["Money customers still owe", "Income compared with last month"], members: ["tracker", "commerce", "sales", "guardian"] },
  { id: "operations", name: "Operations", icon: "📦", goal: "Keep every order, booking and delivery on time, and see early what is running out.", measures: ["Late orders", "Items to buy again"], members: ["commerce", "support", "sales", "tracker"] },
  { id: "partners", name: "Partners", icon: "🌍", goal: "Find shops, creators and partners that fit our products, and prepare the first message to them.", measures: ["Fitting partners found, with the source"], members: ["scout", "affiliate", "sales", "mail"] },
];
const Budget = { monthlyTokens: z.number().int().min(10_000).max(100_000_000).default(1_500_000), monthlyCostUsd: z.number().min(0).max(10_000).nullable().default(null) };
export const DepartmentInput = z.object({
  name: z.string().trim().min(2).max(60), icon: z.string().trim().min(1).max(8).default("🏢"), goal: z.string().trim().min(10, "Say in a sentence what this department should reach").max(2000),
  measures: z.array(z.string().trim().min(1).max(200)).max(6).default([]), members: z.array(z.string().max(80)).max(8).default([]), notes: z.string().trim().max(8000).default(""), everyHours: z.number().int().min(6).max(720).default(24), ...Budget,
}).strict();
type Row = { id: string; workspace_id: string; name: string; icon: string; goal: string; measures: string[]; members: string[]; notes: string; every_hours: number; status: "active" | "paused" | "archived" };
export type Report = { mission_id: string; title: string; run_no: number; status: string; outcome: string; blockers: string[]; tasks_done: number; tasks_total: number; tokens: string; cost_usd: string | null; created_at: Date };
export type DepartmentView = Row & { people: { key: string; name: string; gone: boolean }[]; work: { id: string; title: string; status: string; every_hours: number | null; next_run_at: Date | null; resume_at: Date | null; last_error: string | null }[]; report: Report | null; monthlyTokens: number | null; monthlyCostUsd: number | null; usedTokens: number; usedCost: number };

async function checkMembers(ws: string, members: string[]) {
  const own = await customMembers(ws, members.filter((m) => /^custom:[0-9a-f-]{36}$/.test(m)).map((m) => m.slice(7)), "team"), ok = new Set<string>([...SPECIALISTS, ...own.map((o) => `custom:${o.id}`)]), bad = members.filter((m) => !ok.has(m));
  if (bad.length) throw new AppError("MEMBER_NOT_READY", "One of the agents is not active or does not work in teams", 422);
  return [...new Set(members)];
}
const setBudget = (ws: string, id: string, tokens: number, cost: number | null) => q(`INSERT INTO ai_limits(workspace_id, scope, scope_key, monthly_tokens, monthly_cost_usd) VALUES ($1,'department',$2,$3,$4)
  ON CONFLICT (COALESCE(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, scope_key) DO UPDATE SET monthly_tokens=$3, monthly_cost_usd=$4`, [ws, id, tokens, cost]);
const row = async (ws: string, id: string) => { const d = await q1<Row>(`SELECT * FROM departments WHERE workspace_id=$1 AND id=$2 AND status<>'archived'`, [ws, id]); if (!d) throw notFound("Department"); return d; };
const taken = (e: unknown): never => { if ((e as { code?: string }).code === "23505") throw new AppError("NAME_TAKEN", "A department with this name exists already", 409); throw e; };

export async function createDepartment(ws: string, userId: string, raw: unknown) {
  const b = DepartmentInput.parse(raw), members = await checkMembers(ws, b.members);
  if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM departments WHERE workspace_id=$1 AND status<>'archived'`, [ws]))!.n >= MAX) throw new AppError("TOO_MANY", `At most ${MAX} departments`, 409);
  const { id } = (await q1<{ id: string }>(`INSERT INTO departments(workspace_id, name, icon, goal, measures, members, notes, every_hours, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [ws, b.name, b.icon, b.goal, b.measures, members, b.notes, b.everyHours, userId]).catch(taken))!;
  try { await setBudget(ws, id, b.monthlyTokens, b.monthlyCostUsd); await createMission(ws, userId, { objective: b.goal, title: b.name, successMetrics: b.measures, agents: members, maxTasks: 6, everyHours: b.everyHours }, id); }
  catch (e) { await q(`DELETE FROM ai_limits WHERE workspace_id=$1 AND scope='department' AND scope_key=$2`, [ws, id]); await q(`DELETE FROM departments WHERE id=$1`, [id]); throw e; }
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "department.created", entityType: "department", entityId: id, metadata: { members, everyHours: b.everyHours, monthlyTokens: b.monthlyTokens, monthlyCostUsd: b.monthlyCostUsd } });
  return { id };
}
export async function updateDepartment(ws: string, userId: string, id: string, raw: unknown) {
  const b = DepartmentInput.parse(raw), was = await row(ws, id);
  // Someone who left since then may stay on the list; only new names are checked.
  const members = [...was.members.filter((m) => b.members.includes(m)), ...(await checkMembers(ws, b.members.filter((m) => !was.members.includes(m))))];
  await q(`UPDATE departments SET name=$3, icon=$4, goal=$5, measures=$6, members=$7, notes=$8, every_hours=$9, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [ws, id, b.name, b.icon, b.goal, b.measures, members, b.notes, b.everyHours]).catch(taken);
  await setBudget(ws, id, b.monthlyTokens, b.monthlyCostUsd);
  await q(`UPDATE missions SET title=$3, objective=$4, success_metrics=$5, agents=$6, every_hours=$7, next_run_at=LEAST(next_run_at, now() + make_interval(hours => $7)), updated_at=now() WHERE workspace_id=$1 AND department_id=$2 AND every_hours IS NOT NULL`, [ws, id, b.name, b.goal, b.measures, members, b.everyHours]);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "department.updated", entityType: "department", entityId: id, metadata: { members, monthlyTokens: b.monthlyTokens, monthlyCostUsd: b.monthlyCostUsd } }); return { id };
}
/** Pausing or closing a department stops all of its work; going on continues it. */
export async function setDepartment(ws: string, userId: string, id: string, status: "active" | "paused" | "archived") {
  await row(ws, id); const open = await q<{ id: string; status: string; every_hours: number | null }>(`SELECT id, status, every_hours FROM missions WHERE workspace_id=$1 AND department_id=$2 AND status NOT IN ('cancelled') ORDER BY created_at`, [ws, id]);
  await q(`UPDATE departments SET status=$3, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [ws, id, status]);
  for (const m of open) {
    if (status === "paused" && ["planning", "active"].includes(m.status)) await missionAction(ws, userId, m.id, "pause");
    if (status === "archived" && m.status !== "completed") await missionAction(ws, userId, m.id, "cancel");
    if (status === "active" && m.status === "paused") await missionAction(ws, userId, m.id, "resume");
    if (status === "active" && m.status === "failed" && m.every_hours) await missionAction(ws, userId, m.id, "run_now");
  }
  if (status === "archived") await q(`DELETE FROM ai_limits WHERE workspace_id=$1 AND scope='department' AND scope_key=$2`, [ws, id]);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: `department.${status}`, entityType: "department", entityId: id }); return { ok: true };
}
/** One single task beside the repeating work. */
export async function giveTask(ws: string, userId: string, id: string, task: string) {
  const d = await row(ws, id); if (d.status !== "active") throw new AppError("PAUSED", "This department is paused", 409);
  return { missionId: await createMission(ws, userId, { objective: task, agents: d.members, maxTasks: 4 }, id) };
}
export async function runDepartment(ws: string, userId: string, id: string) {
  const d = await row(ws, id); if (d.status !== "active") throw new AppError("PAUSED", "This department is paused", 409);
  const m = await q1<{ id: string }>(`SELECT id FROM missions WHERE workspace_id=$1 AND department_id=$2 AND every_hours IS NOT NULL AND status<>'cancelled' ORDER BY created_at LIMIT 1`, [ws, id]); if (!m) throw notFound("Work of this department");
  await missionAction(ws, userId, m.id, "run_now"); return { ok: true };
}

async function view(ws: string, d: Row): Promise<DepartmentView> {
  const [own, work, reports, lim, used] = await Promise.all([
    q<{ key: string; name: string; status: string }>(`SELECT 'custom:' || id::text AS key, name, status FROM custom_agents WHERE workspace_id=$1`, [ws]),
    q<DepartmentView["work"][number]>(`SELECT id, title, status, every_hours, next_run_at, resume_at, last_error FROM missions WHERE department_id=$1 AND status IN ('planning','active','paused','failed') ORDER BY every_hours IS NULL, created_at DESC LIMIT 12`, [d.id]),
    departmentReports(ws, d.id, 1),
    q1<{ monthly_tokens: string | null; monthly_cost_usd: string | null }>(`SELECT monthly_tokens, monthly_cost_usd FROM ai_limits WHERE workspace_id=$1 AND scope='department' AND scope_key=$2`, [ws, d.id]),
    q1<{ t: string; c: string }>(`SELECT COALESCE(sum(u.input_tokens + u.output_tokens),0) t, COALESCE(sum(u.cost_usd),0) c FROM ai_usage u JOIN missions m ON m.id=u.mission_id WHERE m.department_id=$1 AND u.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`, [d.id]),
  ]);
  const people = d.members.map((key) => { const o = own.find((x) => x.key === key); return { key, name: AGENTS[key as AgentKey]?.name ?? o?.name ?? "An agent that is gone", gone: key.startsWith("custom:") && o?.status !== "active" }; });
  return { ...d, people, work, report: reports[0] ?? null, monthlyTokens: lim?.monthly_tokens == null ? null : Number(lim.monthly_tokens), monthlyCostUsd: lim?.monthly_cost_usd == null ? null : Number(lim.monthly_cost_usd), usedTokens: Number(used!.t), usedCost: Number(used!.c) };
}
export const departmentReports = (ws: string, id: string, n = 20) => q<Report>(`SELECT r.*, m.title FROM mission_reports r JOIN missions m ON m.id=r.mission_id WHERE r.workspace_id=$1 AND m.department_id=$2 ORDER BY r.created_at DESC LIMIT $3`, [ws, id, n]);
export async function listDepartments(ws: string) { return Promise.all((await q<Row>(`SELECT * FROM departments WHERE workspace_id=$1 AND status<>'archived' ORDER BY created_at`, [ws])).map((d) => view(ws, d))); }
export async function getDepartment(ws: string, id: string) { return view(ws, await row(ws, id)); }
