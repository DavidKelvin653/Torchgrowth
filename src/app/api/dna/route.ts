import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { decideStatement, dnaProfile, saveStatement } from "@/agents/dna";

/** Export: the whole profile as JSON. */
export const GET = authed(async ({ req, user }) => { const ws = await wsOf(req, user); const p = await dnaProfile(ws.id); return { format: "torch-business-dna/1", brand: ws.name, exportedAt: new Date().toISOString(), statements: p.statements, records: p.records }; });
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.discriminatedUnion("op", [z.object({ op: z.literal("save"), category: z.string(), statement: z.string() }).strict(), z.object({ op: z.literal("decide"), id: z.string().uuid(), decision: z.enum(["verify", "reject", "delete"]), statement: z.string().optional() }).strict()]));
  if (b.op === "save") return saveStatement(ws.id, user.id, { category: b.category, statement: b.statement });
  await decideStatement(ws.id, user.id, b.id, b.decision, b.statement);
});
