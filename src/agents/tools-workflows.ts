import { z } from "zod";
import { listWorkflows, runNow } from "@/workflows/service";
import { actor, def, Empty, guarded, ok, uuid } from "./tools-kit";

def({
  id: "workflows_list", title: "Workflows", permission: "read", input: Empty,
  description: "Workflows the owner set up: what starts them, their goal and whether they are on. Look here before you suggest work that a workflow already does.",
  run: (ctx) => guarded(async () => { const l = await listWorkflows(ctx.workspaceId); return ok(l.map((w) => ({ id: w.id, name: w.name, status: w.status, starts: w.definition.trigger.kind, goal: w.definition.goal, runningNow: w.open })), `${l.length} workflow(s)`); }),
});
def({
  id: "workflow_start", title: "Start a workflow", permission: "control", input: z.object({ workflowId: uuid, note: z.string().max(2000).describe("What it should work on") }).strict(),
  description: "Starts a workflow that the owner switched on and that is started by hand. Every action in it still needs its own approval.",
  run: (ctx, i) => guarded(async () => { const r = await runNow(ctx.workspaceId, ctx.userId, i.workflowId, `${actor(ctx)}:${ctx.conversationId ?? ctx.missionId ?? ""}:${new Date().toISOString().slice(0, 16)}`, i.note, actor(ctx)); return ok(r, r.fresh ? "Workflow started" : "It was already started a moment ago"); }),
});
def({
  id: "departments_overview", title: "Departments", permission: "read", input: Empty,
  description: "The owner's departments: their goal, who works in them, and their last report. Look here before you suggest work that a department already does.",
  run: (ctx) => guarded(async () => { const { listDepartments } = await import("./departments"); const l = await listDepartments(ctx.workspaceId); return ok(l.map((d) => ({ id: d.id, name: d.name, goal: d.goal, status: d.status, members: d.people.map((p) => p.name), lastReport: d.report?.outcome.slice(0, 1500) ?? null, needsOwner: d.report?.blockers ?? [] })), `${l.length} departments`); }),
});
def({
  id: "agent_improve", title: "Draft a better version of an agent", permission: "draft", input: z.object({ handle: z.string().max(31).describe("The handle of the owner's agent"), wish: z.string().min(10).max(1000).describe("What went wrong or should be better") }).strict(),
  description: "Drafts a better version of one of the owner's own agents and compares both with its tests. The agent keeps its version until the owner takes the new one. It never gets new tools or permissions by itself.",
  run: (ctx, i) => guarded(async () => { const [{ getCustom }, { startImprovement }] = await Promise.all([import("./custom"), import("./evolve")]); const a = await getCustom(ctx.workspaceId, i.handle); const r = await startImprovement(ctx.workspaceId, ctx.userId, a.id, i.wish, actor(ctx)); return ok({ improvementId: r.id, link: `/builder?a=${a.id}` }, "Torch writes and tests it. The owner decides."); }),
});
def({
  id: "plan_work", title: "Draft an agent or workflow", permission: "draft", input: z.object({ wish: z.string().min(15).max(3000).describe("What should happen by itself, in the owner's words") }).strict(),
  description: "Drafts a new agent and workflows for work that should happen by itself from now on. The owner looks at the draft and decides; nothing runs before that. Use it when the owner asks for work that repeats, or when you see such work.",
  run: (ctx, i) => guarded(async () => { const { newPlan } = await import("./planner"); const r = await newPlan(ctx.workspaceId, ctx.userId, { request: i.wish }, actor(ctx)); return ok({ planId: r.id, link: `/builder?p=${r.id}` }, "Torch writes the draft. The owner finds it in Agent Builder"); }),
});
