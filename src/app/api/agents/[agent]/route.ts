import { authed, wsOf } from "@/lib/api";
import { setAgentModel, setAgentSetting } from "@/ai/config";

// Agent settings: { enabled?, tierOverride?, dailyActionLimit? } or { modelRef: "providerId:modelId" | null }.
export const PATCH = authed<{ agent: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (raw && "modelRef" in raw) {
    const ref = raw.modelRef;
    if (ref !== null && (typeof ref !== "string" || !/^[0-9a-f-]{36}:.{1,120}$/.test(ref))) return Response.json({ error: { code: "VALIDATION", message: "Invalid model" } }, { status: 422 });
    await setAgentModel(ws.id, user.id, params.agent, ref as string | null);
    return { ok: true };
  }
  await setAgentSetting(ws.id, user.id, params.agent, raw);
  return { ok: true };
});
