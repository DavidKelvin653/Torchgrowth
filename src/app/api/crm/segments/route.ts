import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { masked, saveSegment, segmentContacts } from "@/domain/customers";

// { action: "preview", rules } → count + sample; { action: "save", name, rules }
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = z.object({ action: z.enum(["preview", "save"]), name: z.string().trim().max(80).optional(), rules: z.unknown() }).strict().parse(await req.json().catch(() => null));
  if (b.action === "save") return saveSegment(ws.id, `user:${user.id}`, b.name || "Untitled segment", b.rules);
  const r = await segmentContacts(ws.id, b.rules);
  return { count: r.length, sample: r.slice(0, 10).map(masked) };
});
