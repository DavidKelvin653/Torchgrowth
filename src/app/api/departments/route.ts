import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { createDepartment, giveTask, runDepartment, setDepartment, updateDepartment } from "@/agents/departments";

const id = z.string().uuid();
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "department op", 120, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (op) {
    case "create": return createDepartment(ws.id, user.id, b.department);
    case "update": return updateDepartment(ws.id, user.id, id.parse(b.id), b.department);
    case "status": return setDepartment(ws.id, user.id, id.parse(b.id), z.enum(["active", "paused", "archived"]).parse(b.status));
    case "task": return giveTask(ws.id, user.id, id.parse(b.id), z.string().trim().min(10, "Describe the task in a sentence").max(4000).parse(b.task));
    case "run": return runDepartment(ws.id, user.id, id.parse(b.id));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
