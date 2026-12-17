import { z } from "zod";
import { authed, body, wsOf } from "@/lib/api";
import { recordManualPublication } from "@/domain/publish";

// The owner published an approved manual-export post themselves and records its link.
export const POST = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, z.object({ link: z.string().min(10).max(500) }).strict());
  await recordManualPublication(ws.id, z.string().uuid().parse(params.id), user.id, b.link);
  return { ok: true };
});
