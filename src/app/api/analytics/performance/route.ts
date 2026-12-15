import { authed, wsOf } from "@/lib/api";
import { analyticsSummary } from "@/domain/analytics";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const days = Math.min(365, Math.max(7, Number(req.nextUrl.searchParams.get("days") ?? 90) || 90));
  return analyticsSummary(ws.id, ws.timezone, days);
});
