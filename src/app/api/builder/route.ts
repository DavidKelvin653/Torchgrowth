import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { createPlanned, discardPlan, launchPlan, newPlan } from "@/agents/planner";
import { removeTest, saveTest, setPassMark, startTests } from "@/agents/tests";
import { applyImprovement, discardImprovement, giveFeedback, startImprovement } from "@/agents/evolve";
import { forget, forgetAll, forgetWork, keep, setMemory, tell } from "@/agents/own-memory";
import { AppError } from "@/lib/errors";
import { rollbackTool, saveTool, setToolStatus, testTool } from "@/agents/custom-tools";
import { AgentConfig, addKnowledge, createCustom, draftFromDescription, duplicate, exportCustom, importCustom, overlapReport, removeKnowledge, rollback, runCustom, setStatus, updateCustom } from "@/agents/custom";

export const maxDuration = 120;
const id = z.string().uuid();

/** Agent Builder operations. Every change is audited; model calls go through the shared engine and its budgets. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "builder op", 240, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const ctx = { workspaceId: ws.id, tz: ws.timezone, userId: user.id };
  switch (op) {
    case "draft": await limit(user, "builder draft", 30, 3600); return draftFromDescription(ctx, String(b.description ?? ""));
    case "overlap": return { overlap: overlapReport(AgentConfig.parse(b.config)) };
    case "create": return createCustom(ws.id, user.id, b.agent);
    case "update": return updateCustom(ws.id, user.id, id.parse(b.id), b.patch);
    case "status": return setStatus(ws.id, user.id, id.parse(b.id), z.enum(["draft", "active", "archived"]).parse(b.status), b.anyway === true);
    case "rollback": return rollback(ws.id, user.id, id.parse(b.id), z.number().int().min(1).parse(b.version));
    case "duplicate": return duplicate(ws.id, user.id, id.parse(b.id), z.string().parse(b.handle), typeof b.name === "string" ? b.name : undefined);
    case "export": return exportCustom(ws.id, id.parse(b.id));
    case "import": return importCustom(ws.id, user.id, b.doc, typeof b.handle === "string" && b.handle ? b.handle : undefined);
    case "knowledge.add": return { id: await addKnowledge(ws.id, user.id, id.parse(b.id), { title: b.title, content: b.content }) };
    case "knowledge.remove": await removeKnowledge(ws.id, user.id, id.parse(b.id), id.parse(b.docId)); return { ok: true };
    case "test": {
      await limit(user, "builder test", 60, 3600);
      const r = await runCustom(ctx, id.parse(b.id), { messages: [{ role: "user", content: z.string().trim().min(1).max(4000).parse(b.message) }], trigger: "playground", version: typeof b.version === "number" ? b.version : undefined });
      return { text: r.text, version: r.version, model: r.model, provider: r.providerLabel, usage: r.usage, tools: r.toolEvents.map((e) => ({ tool: e.tool, status: e.outcome.status })), withheldTools: r.withheldTools, knowledge: r.knowledge };
    }
    case "plan.new": await limit(user, "builder draft", 30, 3600); return newPlan(ws.id, user.id, { request: b.request, ...(b.workflowId ? { workflowId: b.workflowId } : {}) });
    case "plan.create": return createPlanned(ws.id, user.id, id.parse(b.id), z.array(z.number().int().min(0).max(9)).max(5).default([]).parse(b.leaveOut));
    case "plan.launch": return launchPlan(ws.id, user.id, ws.timezone, id.parse(b.id), b.anyway === true);
    case "plan.discard": return discardPlan(ws.id, user.id, id.parse(b.id));
    case "tests.save": return saveTest(ws.id, user.id, id.parse(b.id), b.test, b.testId ? id.parse(b.testId) : undefined);
    case "tests.remove": return removeTest(ws.id, user.id, id.parse(b.id), id.parse(b.testId));
    case "tests.mark": return setPassMark(ws.id, user.id, id.parse(b.id), z.number().int().min(1).max(100).parse(b.mark));
    case "tests.run": await limit(user, "builder test", 60, 3600); return startTests(ws.id, user.id, id.parse(b.id));
    case "improve.new": await limit(user, "builder draft", 30, 3600); return startImprovement(ws.id, user.id, id.parse(b.id), z.string().max(1000).default("").parse(b.wish), `user:${user.id}`);
    case "improve.apply": { const r = await applyImprovement(ws.id, user.id, id.parse(b.improvementId), z.array(z.string().max(80)).max(6).default([]).parse(b.grant)); if (r.retest) await startTests(ws.id, user.id, id.parse(b.id)); return r; }
    case "improve.discard": return discardImprovement(ws.id, user.id, id.parse(b.improvementId));
    case "feedback": return giveFeedback(ws.id, user.id, id.parse(b.runId), b.good === true, z.string().max(500).default("").parse(b.note));
    case "memory.tell": return tell(ws.id, user.id, id.parse(b.id), z.string().max(1000).parse(b.text));
    case "memory.keep": return keep(ws.id, user.id, id.parse(b.id), id.parse(b.noteId));
    case "memory.forget": return b.runId ? forgetWork(ws.id, user.id, id.parse(b.id), id.parse(b.runId)) : forget(ws.id, user.id, id.parse(b.id), id.parse(b.noteId));
    case "memory.clear": return forgetAll(ws.id, user.id, id.parse(b.id));
    case "memory.set": return setMemory(ws.id, user.id, id.parse(b.id), z.boolean().parse(b.on), z.number().int().parse(b.days));
    case "tool.save": return saveTool(ws.id, user.id, b.tool);
    case "tool.status": return setToolStatus(ws.id, user.id, id.parse(b.id), z.enum(["active", "off"]).parse(b.status));
    case "tool.rollback": return rollbackTool(ws.id, user.id, id.parse(b.id), z.number().int().min(1).parse(b.version));
    case "tool.test": await limit(user, "tool test", 60, 3600); return testTool(ws.id, user.id, id.parse(b.id), b.input);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
