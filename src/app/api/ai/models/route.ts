import { authed, wsOf } from "@/lib/api";
import { addModel } from "@/ai/config";
import { catalogue } from "@/ai/gateway";
import { builtinStatus } from "@/ai/builtin";

// The workspace's model catalogue (own providers + opted-in built-in models). Never includes credentials.
export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const cat = await catalogue(ws.id);
  return {
    builtin: await builtinStatus(),
    models: cat.map((c) => ({ ref: c.ref, label: c.label, provider: c.provider.label, model: c.model, tier: c.tier, tools: c.tools, vision: c.vision, structured: c.structured, builtin: c.builtin, autoAllowed: c.autoAllowed, available: c.available, paid: c.provider.is_paid })),
  };
});
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await addModel(ws.id, user.id, await req.json().catch(() => null));
  return { ok: true };
});
