import { z } from "zod";
import { AppError } from "@/lib/errors";
import { registerTool, type AgentTool, type ToolCtx, type ToolResult } from "./tools";

/** Shared helpers for specialist tool modules. */
export const ok = (data: unknown, summary: string): ToolResult => ({ ok: true, data, summary });
export const fail = (code: string, message: string): ToolResult => ({ ok: false, code, message });
export const def = <I>(t: AgentTool<I>) => registerTool(t as unknown as AgentTool<unknown>);
export const Empty = z.object({}).strict();
export const uuid = z.string().uuid();
export const actor = (ctx: ToolCtx) => `agent:${ctx.agent}`;
export async function guarded(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError) return fail(e.code, e.message);
    if (e instanceof z.ZodError) return fail("INVALID_INPUT", e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    throw e;
  }
}
