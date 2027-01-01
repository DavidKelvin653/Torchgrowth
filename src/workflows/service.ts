import { DateTime } from "luxon";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { log } from "@/lib/log";
import { stopped } from "@/messaging/auto-reply";
import { assertPlan } from "@/domain/plans";
import { AGENTS, AGENT_KEYS } from "@/agents/registry";
import { activeTools, findTool } from "@/agents/custom-tools";
import { resolveAgent } from "@/agents/guardian";
import { listCustom } from "@/agents/custom";
import { TOOLS, type AgentTool } from "@/agents/tools";
import { allSteps, checkDefinition, EVENT_FIELDS, refsIn, type DefinitionT, type TriggerT } from "./definition";
import { happened, latest } from "./events";
import { agentKnown, dueRuns, startJob } from "./run";

/** A workflow cannot start workflows, or ask another agent to act for it. */
export const NEVER = ["workflow_start", "consult_agent", "plan_work", "agent_improve"];
export type Field = { name: string; type: string; required: boolean; about: string; options?: string[] };
export function fieldsOf(t: AgentTool<unknown>): Field[] {
  let j: { properties?: Record<string, { type?: string; description?: string; enum?: unknown[]; anyOf?: { type?: string; enum?: unknown[] }[] }>; required?: string[] };
  try { j = z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }) as never; } catch { return []; }
  return Object.entries(j.properties ?? {}).map(([name, p]) => { const o = p.anyOf?.find((x) => x.type !== "null") ?? p, e = p.enum ?? o.enum; return { name, type: p.type ?? o.type ?? "any", required: (j.required ?? []).includes(name), about: p.description ?? "", ...(e ? { options: e.map(String) } : {}) }; });
}
/** Whether the value at this place is, holds or lies inside a reference, so its type is not known yet. */
function touchesRef(input: unknown, path: PropertyKey[]): boolean {
  let at = input; for (const k of path) { if (typeof at === "string") break; at = at && typeof at === "object" ? (at as Record<PropertyKey, unknown>)[k] : undefined; } return refsIn(at).length > 0;
}
type Shape = { type?: string; description?: string; enum?: unknown[]; const?: unknown; anyOf?: Shape[]; oneOf?: Shape[]; items?: Shape; properties?: Record<string, Shape>; required?: string[] };
/** The whole input of a tool in short words, with what goes inside a field, so a model does not have to guess names. * = required. */
export function inputText(t: AgentTool<unknown>): string {
  const say = (s: Shape, depth: number): string => {
    if (s.enum) return s.enum.map(String).join("|"); if (s.const !== undefined) return String(s.const);
    const l = (s.anyOf ?? s.oneOf)?.filter((x) => x.type !== "null"); if (l?.length) return depth > 3 ? "any" : [...new Set(l.map((x) => say(x, depth + 1)))].join(" or ");
    if (s.type === "array") return `list of ${s.items ? say(s.items, depth + 1) : "any"}`;
    if (s.type === "object" && s.properties) return depth > 3 ? "object" : `{${Object.entries(s.properties).map(([k, v]) => `${k}${s.required?.includes(k) ? "*" : ""}: ${say(v, depth + 1)}${v.description ? ` (${v.description.slice(0, 80)})` : ""}`).join(", ")}}`;
    return s.type ?? "any";
  };
  try { return say(z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }) as Shape, 0).slice(0, 1500); } catch { return "unknown"; }
}
/** Stands for an agent that is only planned, so its workflows can be checked before it exists. */
export const NEW_AGENT = "custom:new";
export async function check(ws: string, raw: unknown, planned?: { name: string; tools: string[] }): Promise<DefinitionT> {
  const d = checkDefinition(raw), bad = (m: string) => new AppError("WORKFLOW_INVALID", m, 422), seen = new Map<string, Awaited<ReturnType<typeof resolveAgent>>>();
  const who = async (k: string) => { if (planned && k === NEW_AGENT) return planned; if (!seen.has(k)) seen.set(k, agentKnown(k) ? await resolveAgent(ws, k) : null); const a = seen.get(k); if (!a) throw bad("Choose an agent that exists"); return a; };
  await who(d.agent);
  for (const s of allSteps([...d.steps, ...d.onFail])) {
    if (s.kind === "agent" && s.agent) await who(s.agent);
    if (s.kind !== "tool") continue;
    const a = await who(s.agent ?? d.agent), t = await findTool(ws, s.tool);
    if (!t || NEVER.includes(s.tool) || t.permission === "spend") throw bad(`"${s.title}" uses a tool that is not available in workflows: "${s.tool.slice(0, 60)}"`);
    if (!a.tools.includes(s.tool)) throw bad(`${a.name} may not use ${t.title}. Choose another agent for "${s.title}"`);
    if (s.retries && t.permission !== "read") throw bad("Trying again is only for steps that look something up");
    const f = fieldsOf(t), lack = f.find((x) => x.required && (s.input[x.name] === undefined || s.input[x.name] === "")); if (lack) throw bad(`"${s.title}" needs ${lack.name}`);
    // Without references the input is already final, so a mistake shows now and not during the night.
    // With references, everything that is not one is checked all the same.
    const p = t.input.safeParse(s.input), wrong = p.success ? undefined : p.error.issues.find((i) => i.code === "unrecognized_keys" || !touchesRef(s.input, i.path)); if (wrong) throw bad(`"${s.title}": ${wrong.path.join(".")} ${wrong.message}`);
    // What a later step takes from an answer must be in that answer.
    if (t.gives) for (const r of allSteps([...d.steps, ...d.onFail]).flatMap((x) => refsIn(x))) { const m = /^steps\.([^.]+)\.data(?:\.(.+))?$/.exec(r); if (m?.[1] !== s.id || !m[2]) continue; const [k, sub] = m[2].split("."), many = t.gives[0] === "[]", name = many ? (/^\d+$/.test(k!) ? sub : k) : k; if ((many && !/^\d+$/.test(k!)) || (name && !t.gives.includes(name))) throw bad(`{{${r}}} does not exist. "${s.title}" gives ${many ? "a list of " : ""}${t.gives.filter((g) => g !== "[]").join(", ")}`); }
  }
  return d;
}
type Wf = { id: string; name: string; status: "draft" | "active" | "off"; current_version: number; tested_version: number | null; hook_hash: string | null; next_run_at: Date | null; created_by: string | null; definition: DefinitionT };
const GET = `SELECT w.*, v.definition FROM workflows w JOIN workflow_versions v ON v.workflow_id=w.id AND v.version=w.current_version WHERE w.workspace_id=$1`;
export async function getWorkflow(ws: string, id: string) { const w = await q1<Wf>(`${GET} AND w.id=$2`, [ws, id]); if (!w) throw notFound("Workflow"); return w; }

export async function saveWorkflow(ws: string, userId: string, raw: unknown) {
  const b = z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(2).max(80), definition: z.unknown() }).strict().parse(raw), d = await check(ws, b.definition);
  if (b.id) await getWorkflow(ws, b.id); else if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM workflows WHERE workspace_id=$1`, [ws]))!.n >= 50) throw new AppError("TOO_MANY", "At most 50 workflows", 409);
  const id = await tx(async (c) => {
    // A changed workflow is off until it was tried and switched on again. Runs that already started keep their version.
    const w = b.id ? await q1<{ id: string; current_version: number }>(`UPDATE workflows SET name=$3, current_version=current_version+1, status='draft', next_run_at=NULL, updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id, current_version`, [ws, b.id, b.name], c)
      : await q1<{ id: string; current_version: number }>(`INSERT INTO workflows(workspace_id, name, created_by) VALUES ($1,$2,$3) RETURNING id, current_version`, [ws, b.name, userId], c);
    await q(`DELETE FROM birthday_switch WHERE workflow_id=$1`, [w!.id], c); // The owner's standing yes was for the words before.
    await q(`INSERT INTO workflow_versions(workflow_id, workspace_id, version, definition, created_by) VALUES ($1,$2,$3,$4,$5)`, [w!.id, ws, w!.current_version, JSON.stringify(d), `user:${userId}`], c); return w!.id;
  });
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: b.id ? "workflow.updated" : "workflow.created", entityType: "workflow", entityId: id }); return { id };
}
export async function rollbackWorkflow(ws: string, userId: string, id: string, version: number) {
  const w = await getWorkflow(ws, id), v = await q1<{ definition: DefinitionT }>(`SELECT definition FROM workflow_versions WHERE workspace_id=$1 AND workflow_id=$2 AND version=$3`, [ws, id, version]); if (!v) throw notFound("Version");
  return saveWorkflow(ws, userId, { id, name: w.name, definition: v.definition });
}
export function nextTime(t: TriggerT, tz: string, from = new Date()): Date | null {
  if (t.kind === "every") return new Date(from.getTime() + t.hours * 3600_000); if (t.kind !== "schedule" && t.kind !== "date") return null;
  const now = DateTime.fromJSDate(from, { zone: tz }), [h, m] = t.time.split(":").map(Number);
  if (t.kind === "date") {
    const p = t.on.split("-").map(Number), day = p.at(-1)!, at = (first: DateTime) => first.set({ day: Math.min(day, first.daysInMonth!), hour: h, minute: m }), month = now.startOf("month");
    const next = p.length === 1 ? [0, 1].map((i) => at(month.plus({ months: i }))) : p.length === 2 ? [0, 1].map((i) => at(month.startOf("year").plus({ years: i }).set({ month: p[0] }))) : [at(DateTime.fromObject({ year: p[0], month: p[1], day: 1 }, { zone: tz }))];
    return next.find((d) => d > now)?.toJSDate() ?? null;
  }
  for (let i = 0; i <= 7; i++) { const d = now.startOf("day").plus({ days: i }).set({ hour: h, minute: m }); if (d > now && t.days.includes(d.weekday)) return d.toJSDate(); } return null;
}
export async function setWorkflowStatus(ws: string, userId: string, tz: string, id: string, status: "active" | "off") {
  const w = await getWorkflow(ws, id);
  if (status === "active") {
    await check(ws, w.definition); if (w.tested_version !== w.current_version) throw new AppError("TRY_FIRST", "Try it once first. Nothing is sent or changed in a try-out", 409);
    if (w.definition.trigger.kind === "webhook" && !w.hook_hash) throw new AppError("HOOK_MISSING", "Create its web address first", 409);
    if (w.definition.trigger.kind === "date" && !nextTime(w.definition.trigger, tz)) throw new AppError("DAY_OVER", "That day is over. Choose another day first", 409);
    for (const s of allSteps([...w.definition.steps, ...w.definition.onFail])) { const m = /^custom:(.+)$/.exec(("agent" in s && s.agent) || w.definition.agent); if (m && !(await q1(`SELECT 1 FROM custom_agents WHERE workspace_id=$1 AND id=$2 AND status='active'`, [ws, m[1]]))) throw new AppError("AGENT_DRAFT", "Its agent is not active. Activate it in Agent Builder first", 409); }
  }
  // Only what happens from now on starts it, never what lies in the past.
  await q(`UPDATE workflows SET status=$3, active_since=CASE WHEN $3='active' THEN now() END, events_until=CASE WHEN $3='active' THEN now() END, next_run_at=$4, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [ws, id, status, status === "active" ? nextTime(w.definition.trigger, tz) : null]);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: `workflow.${status}`, entityType: "workflow", entityId: id, metadata: { version: w.current_version } }); return { ok: true };
}
/** The address is a secret: whoever has it can start this workflow. It is shown once. */
export async function newHook(ws: string, userId: string, id: string, origin: string) {
  await getWorkflow(ws, id); const token = randomToken(32); await q(`UPDATE workflows SET hook_hash=$3 WHERE workspace_id=$1 AND id=$2`, [ws, id, sha256Hex(token)]);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "workflow.hook_created", entityType: "workflow", entityId: id }); return { url: `${origin.replace(/\/+$/, "")}/api/webhooks/workflow/${token}` };
}

// ---- starting -----------------------------------------------------------------------------------------
type Start = { key: string; input?: Record<string, unknown>; contactId?: string | null; dry?: boolean; userId?: string | null };
/** Starts at most one run for a key. Returns null when the day's limit is reached. */
async function start(w: { id: string; workspace_id: string; name: string; current_version: number; created_by: string | null; definition: DefinitionT }, i: Start): Promise<{ runId: string; fresh: boolean } | null> {
  await assertPlan(w.workspace_id, "/api/workflows", "POST", async () => "run");
  return tx(async (c) => {
    await q(`SELECT 1 FROM workflows WHERE id=$1 FOR UPDATE`, [w.id], c);
    const had = await q1<{ id: string }>(`SELECT id FROM workflow_runs WHERE workflow_id=$1 AND trigger_key=$2`, [w.id, i.key], c); if (had) return { runId: had.id, fresh: false };
    const n = (await q1<{ day: number; open: number }>(`SELECT (SELECT count(*)::int FROM workflow_runs WHERE workflow_id=$1 AND dry=$3 AND created_at > now() - interval '1 day') "day", (SELECT count(*)::int FROM workflow_runs WHERE workspace_id=$2 AND status IN ('running','waiting','paused')) "open"`, [w.id, w.workspace_id, Boolean(i.dry)], c))!;
    if (n.day >= w.definition.limits.runsPerDay || n.open >= 500) { if (await q1(`UPDATE workflows SET capped_on=current_date WHERE id=$1 AND capped_on IS DISTINCT FROM current_date RETURNING id`, [w.id], c)) await notify({ workspaceId: w.workspace_id, severity: "warning", kind: "workflow", message: `The workflow ${w.name} reached its limit for today. What comes now does not start it.`, entityType: "workflow", entityId: w.id }, c); return null; }
    const r = (await q1<{ id: string }>(`INSERT INTO workflow_runs(workflow_id, workspace_id, version, trigger_key, input, contact_id, dry, started_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [w.id, w.workspace_id, w.current_version, i.key, JSON.stringify(i.input ?? {}), i.contactId ?? null, Boolean(i.dry), i.userId ?? w.created_by], c))!;
    await startJob(r.id, c); return { runId: r.id, fresh: true };
  });
}
const limitHit = () => new AppError("LIMIT", "This workflow reached its limit for today", 429);
export async function runNow(ws: string, userId: string | null, id: string, requestId: string, note = "", by = `user:${userId}`) {
  const w = await getWorkflow(ws, id); if (w.status !== "active") throw new AppError("NOT_ACTIVE", "Switch it on first", 409); if (await stopped()) throw new AppError("EMERGENCY_STOP", "Emergency stop is on", 409);
  if (["event"].includes(w.definition.trigger.kind)) throw new AppError("NEEDS_EVENT", "This workflow starts by itself when its event happens. Use the try-out to see it", 409);
  const r = await start({ ...w, workspace_id: ws }, { key: `manual:${requestId}`, input: { text: note.slice(0, 4000) }, userId }); if (!r) throw limitHit();
  if (r.fresh) await audit({ workspaceId: ws, actor: by, action: "workflow.started", entityType: "workflow", entityId: id }); return r;
}
/** Looks things up for real and shows what every other step would do. It uses the latest real event, or an example. */
export async function tryOut(ws: string, userId: string, id: string, requestId: string) {
  const w = await getWorkflow(ws, id); await check(ws, w.definition); if (await stopped()) throw new AppError("EMERGENCY_STOP", "Emergency stop is on", 409);
  const t = w.definition.trigger, e = t.kind === "event" ? await latest(ws, t.event) : null;
  const input = t.kind === "event" ? (e?.data ?? Object.fromEntries(EVENT_FIELDS[t.event].filter((f) => !/Id$/.test(f)).map((f) => [f, `example ${f}`]))) : { text: "example text" };
  const r = await start({ ...w, workspace_id: ws }, { key: `try:${requestId}`, input, contactId: e?.contact_id, dry: true, userId }); if (!r) throw limitHit(); return r;
}
export async function hookCall(token: string, body: unknown, key: string | null) {
  const w = await q1<Wf & { workspace_id: string }>(`SELECT w.*, v.definition FROM workflows w JOIN workflow_versions v ON v.workflow_id=w.id AND v.version=w.current_version JOIN workspaces s ON s.id=w.workspace_id AND s.status='ACTIVE' WHERE w.hook_hash=$1 AND w.status='active'`, [sha256Hex(token)]);
  if (!w || w.definition.trigger.kind !== "webhook") throw notFound("Workflow"); if (await stopped()) throw new AppError("EMERGENCY_STOP", "Not available now", 503);
  const r = await start(w, { key: `hook:${key ? sha256Hex(key) : randomToken(16)}`, input: { body: (body ?? null) as never } }); if (!r) throw limitHit(); return { accepted: true, repeated: !r.fresh };
}
/** Every minute: starts what is due and looks for events, then wakes runs that wait. */
export async function workflowTick(now = new Date()) {
  const out = { started: 0, woken: 0 }; if (await stopped()) return out;
  for (const w of await q<Wf & { workspace_id: string; tz: string; events_until: Date }>(`SELECT w.*, v.definition, s.timezone tz FROM workflows w JOIN workflow_versions v ON v.workflow_id=w.id AND v.version=w.current_version JOIN workspaces s ON s.id=w.workspace_id AND s.status='ACTIVE' WHERE w.status='active' AND (w.next_run_at <= $1 OR v.definition->'trigger'->>'kind'='event')`, [now])) try {
    const t = w.definition.trigger;
    if (t.kind === "event") {
      // Look back ten minutes for records that were saved late. The key keeps each from starting it twice.
      const active = (await q1<{ a: Date }>(`SELECT active_since a FROM workflows WHERE id=$1`, [w.id]))!.a, since = new Date(Math.max(active.getTime(), w.events_until.getTime() - 600_000, now.getTime() - 86400_000)), found = await happened(w.workspace_id, t.event, since, null, 500);
      for (const e of found) if ((await start(w, { key: `event:${e.id}`, input: e.data, contactId: e.contact_id }))?.fresh) out.started++;
      await q(`UPDATE workflows SET events_until=$2 WHERE id=$1 AND status='active'`, [w.id, found.length >= 500 ? found.at(-1)!.at : now]);
    } else {
      // After a long stop it runs once, not once for every time it missed.
      const was = w.next_run_at!; if (!(await q1(`UPDATE workflows SET next_run_at=$3 WHERE id=$1 AND status='active' AND date_trunc('milliseconds', next_run_at)=$2 RETURNING id`, [w.id, was, nextTime(t, w.tz, now)]))) continue;
      if ((await start(w, { key: `time:${was.toISOString()}`, input: { time: was.toISOString() } }))?.fresh) out.started++;
    }
  } catch (e) { log("warn", "workflow not started", { workflowId: w.id, err: (e as Error).message }); }
  out.woken = await dueRuns(); return out;
}
/** Records of finished runs can hold customers' words, so they are kept for 90 days. */
export const forgetRuns = async () => (await q(`DELETE FROM workflow_runs WHERE finished_at < now() - interval '90 days' RETURNING id`)).length;

// ---- reading ------------------------------------------------------------------------------------------
export type WorkflowView = { id: string; name: string; status: string; version: number; tried: boolean; hasHook: boolean; nextAt: string | null; definition: DefinitionT; open: number; versions: number[] };
export async function listWorkflows(ws: string): Promise<WorkflowView[]> {
  return (await q<Wf & { open: number; versions: number[] }>(`${GET.replace("v.definition", "v.definition, (SELECT count(*)::int FROM workflow_runs r WHERE r.workflow_id=w.id AND NOT r.dry AND r.status IN ('running','waiting','paused')) open, ARRAY(SELECT version FROM workflow_versions x WHERE x.workflow_id=w.id ORDER BY version DESC LIMIT 20) versions")} ORDER BY w.status='active' DESC, w.name`, [ws]))
    .map((w) => ({ id: w.id, name: w.name, status: w.status, version: w.current_version, tried: w.tested_version === w.current_version, hasHook: Boolean(w.hook_hash), nextAt: w.next_run_at?.toISOString() ?? null, definition: w.definition, open: w.open, versions: w.versions }));
}
export type RunView = { id: string; workflowId: string; name: string; version: number; status: string; dry: boolean; outcome: string | null; at: string; tokens: number };
export const listRuns = async (ws: string, workflowId?: string): Promise<RunView[]> => (await q<{ id: string; workflow_id: string; name: string; version: number; status: string; dry: boolean; outcome: string | null; created_at: Date; tokens: number }>(`SELECT r.id, r.workflow_id, w.name, r.version, r.status, r.dry, r.outcome, r.created_at, r.tokens FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id WHERE r.workspace_id=$1 AND ($2::uuid IS NULL OR r.workflow_id=$2) ORDER BY r.created_at DESC LIMIT 30`, [ws, workflowId ?? null])).map((r) => ({ id: r.id, workflowId: r.workflow_id, name: r.name, version: r.version, status: r.status, dry: r.dry, outcome: r.outcome, at: r.created_at.toISOString(), tokens: r.tokens }));
export type StepView = { id: string; path: string; kind: string; title: string; status: string; attempt: number; input: unknown; output: Record<string, unknown> | null; error: string | null; approvalId: string | null; wakeAt: string | null };
export async function getRun(ws: string, id: string) {
  const r = (await listRunsById(ws, id)); const steps = await q<{ id: string; path: string; kind: string; title: string; status: string; attempt: number; input: unknown; output: Record<string, unknown> | null; error: string | null; approval_id: string | null; wake_at: Date | null }>(`SELECT * FROM workflow_steps WHERE run_id=$1 ORDER BY started_at, path`, [id]);
  return { ...r, steps: steps.map((s): StepView => ({ id: s.id, path: s.path, kind: s.kind, title: s.title, status: s.status, attempt: s.attempt, input: s.input, output: s.output, error: s.error, approvalId: s.approval_id, wakeAt: s.wake_at?.toISOString() ?? null })) };
}
async function listRunsById(ws: string, id: string) {
  const r = await q1<{ id: string; workflow_id: string; name: string; version: number; status: string; dry: boolean; outcome: string | null; input: unknown; created_at: Date; tokens: number }>(`SELECT r.*, w.name FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id WHERE r.workspace_id=$1 AND r.id=$2`, [ws, id]); if (!r) throw notFound("Run");
  return { id: r.id, workflowId: r.workflow_id, name: r.name, version: r.version, status: r.status, dry: r.dry, outcome: r.outcome, input: r.input, at: r.created_at.toISOString(), tokens: r.tokens };
}
/** Questions, and steps that were cut off: only a person can decide these. */
export const openQuestions = (ws: string) => q<{ id: string; run_id: string; name: string; title: string; status: string; question: string | null; wake_at: Date | null }>(`SELECT s.id, s.run_id, w.name, s.title, s.status, s.input->>'question' question, s.wake_at FROM workflow_steps s JOIN workflow_runs r ON r.id=s.run_id JOIN workflows w ON w.id=r.workflow_id WHERE s.workspace_id=$1 AND r.status IN ('running','waiting') AND (s.status='unclear' OR (s.kind='ask' AND s.status='waiting')) ORDER BY s.started_at LIMIT 50`, [ws]);
export type AgentChoice = { key: string; name: string; tools: { id: string; title: string; about: string; permission: string; asks: boolean; fields: Field[] }[] };
export async function choices(ws: string): Promise<AgentChoice[]> {
  const all = new Map<string, AgentTool<unknown>>([...Object.values(TOOLS), ...(await activeTools(ws))].map((t) => [t.id, t])), cache = new Map<string, AgentChoice["tools"][number]>();
  const tools = (ids: string[]) => ids.filter((t) => !NEVER.includes(t) && all.get(t) && all.get(t)!.permission !== "spend").map((id) => { if (!cache.has(id)) { const t = all.get(id)!; cache.set(id, { id, title: t.title, about: t.description, permission: t.permission, asks: Boolean(t.sensitive), fields: fieldsOf(t) }); } return cache.get(id)!; }).sort((a, b) => a.title.localeCompare(b.title));
  return [...(await listCustom(ws)).filter((a) => a.status === "active").map((a) => ({ key: `custom:${a.id}`, name: a.name, tools: tools(a.config.tools) })), ...AGENT_KEYS.map((k) => ({ key: k, name: AGENTS[k].name, tools: tools(AGENTS[k].tools) }))];
}
