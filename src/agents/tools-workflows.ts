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
