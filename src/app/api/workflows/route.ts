import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { setBirthdaySwitch } from "@/domain/birthday-switch";
import { answerStep, controlRun, resolveStep } from "@/workflows/run";
import { newHook, rollbackWorkflow, runNow, saveWorkflow, setWorkflowStatus, tryOut } from "@/workflows/service";

/** Everything here needs a manager (roles.ts). */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "workflows", 300, 3600);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, id = () => z.string().uuid().parse(b.id), request = () => z.string().uuid().parse(b.requestId);
  switch (b.op) {
    case "save": return saveWorkflow(ws.id, user.id, b.workflow);
    case "status": return setWorkflowStatus(ws.id, user.id, ws.timezone, id(), z.enum(["active", "off"]).parse(b.status));
    case "birthday": return setBirthdaySwitch(ws, user.id, id(), z.boolean().parse(b.on), z.string().max(64).default("").parse(b.hash)); // the owner alone, checked inside
    case "rollback": return rollbackWorkflow(ws.id, user.id, id(), z.number().int().min(1).parse(b.version));
    case "hook": return newHook(ws.id, user.id, id(), env().APP_BASE_URL);
    case "try": return tryOut(ws.id, user.id, id(), request());
    case "run": return runNow(ws.id, user.id, id(), request(), z.string().max(4000).default("").parse(b.note));
    case "answer": return answerStep(ws.id, user.id, id(), z.enum(["yes", "no"]).parse(b.answer), z.string().max(1000).default("").parse(b.note));
    case "resolve": return resolveStep(ws.id, user.id, id(), z.enum(["happened", "again", "stop"]).parse(b.what));
    case "pause": case "resume": case "cancel": return controlRun(ws.id, user.id, id(), b.op);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
