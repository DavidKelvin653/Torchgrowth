import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { exportSignups } from "@/domain/launches";

// CSV export of consented sign-ups (personal data: audited).
export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  await limit(user, "sign-up export", 30, 3600);
  const csv = await exportSignups(ws.id, `user:${user.id}`, z.string().uuid().parse(params.id));
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="signups-${params.id.slice(0, 8)}.csv"`, "Cache-Control": "no-store" } });
});
