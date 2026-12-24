import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { problems, simulate, TEMPLATES, type Range } from "@/domain/simulator";

/** Saves a scenario. The result is computed here, so a stored result always matches its inputs. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ name: z.string().trim().min(1).max(120), template: z.string().max(30), inputs: z.record(z.string().max(30), z.tuple([z.number(), z.number(), z.number()])) }).strict());
  const t = TEMPLATES.find((x) => x.id === b.template);
  if (!t) throw notFound("Template");
  const bad = problems(t, b.inputs as Record<string, Range>);
  if (bad.length) throw new AppError("BAD_INPUTS", bad[0]!, 422);
  const inputs = Object.fromEntries(t.fields.map((f) => [f.key, b.inputs[f.key]])) as Record<string, Range>;
  return q1(`INSERT INTO simulations(workspace_id, name, template, inputs, result, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [ws.id, b.name, t.id, JSON.stringify(inputs), JSON.stringify(simulate(t.id, inputs)), user.id]);
});
export const DELETE = authed(async ({ req, user }) => { const ws = await wsOf(req, user); const id = z.string().uuid().parse(req.nextUrl.searchParams.get("id")); await q(`DELETE FROM simulations WHERE workspace_id=$1 AND id=$2`, [ws.id, id]); });
