import { z } from "zod";
import { AppError } from "@/lib/errors";
import { engineGenerate } from "./engine";
import { catalogue } from "./gateway";

/**
 * Model comparison: the same prompt to 2–3 chosen models in parallel, each through the normal budget and
 * reservation rules. Results show the actual model, tokens and cost. No tools are offered.
 */
export const CompareInput = z.object({ prompt: z.string().trim().min(3).max(4000), modelRefs: z.array(z.string().regex(/^[0-9a-f-]{36}:.{1,120}$/)).min(2).max(3) }).strict();

export async function compareModels(workspaceId: string, userId: string, raw: unknown) {
  const b = CompareInput.parse(raw);
  const cat = await catalogue(workspaceId);
  for (const r of b.modelRefs) if (!cat.some((c) => c.ref === r)) throw new AppError("MODEL_UNAVAILABLE", "One of the selected models is not available", 422);
  const results = await Promise.allSettled(b.modelRefs.map((ref) => engineGenerate({
    workspaceId, userId, purpose: "compare", tier: "light", modelRef: ref, noFallback: true, maxSteps: 1, maxOutputTokens: 800,
    system: "Answer the owner's prompt for a small-business marketing context. Be concise. Do not invent facts.",
    messages: [{ role: "user", content: b.prompt }],
  })));
  return results.map((r, i) => {
    const c = cat.find((x) => x.ref === b.modelRefs[i])!;
    return r.status === "fulfilled"
      ? { ref: c.ref, label: c.label, ok: true as const, text: r.value.text, model: r.value.model, inputTokens: r.value.usage.inputTokens, outputTokens: r.value.usage.outputTokens, costUsd: r.value.usage.costUsd }
      : { ref: c.ref, label: c.label, ok: false as const, error: (r.reason as Error).message };
  });
}
