import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { approveExternal, reinspectExternal, setExternalStatus } from "@/agents/connect";

// { action: "approve", ...ApproveInput } | { action: "reinspect" } | { action: "disable" | "enable" | "disconnect" }
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "agent connect action", 60, 3600);
  const id = z.string().uuid().parse(params.id);
  const raw = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { action, ...rest } = raw;
  if (action === "approve") { await approveExternal(ws.id, user.id, id, rest); return { ok: true }; }
  if (action === "reinspect") return { inspection: await reinspectExternal(ws.id, user.id, id) };
  const a = z.enum(["disable", "enable", "disconnect"]).parse(action);
  await setExternalStatus(ws.id, user.id, id, a);
  return { ok: true };
});
