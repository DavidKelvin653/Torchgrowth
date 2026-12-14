import { authed, wsOf } from "@/lib/api";
import { operationalStats } from "@/lib/queries";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const days = Math.min(365, Math.max(1, Number(req.nextUrl.searchParams.get("days") ?? 30) || 30));
  return { ...(await operationalStats(ws.id, days)), note: "Operational counts from Torch Growth's own database. LinkedIn audience analytics are not available without additional LinkedIn permissions." };
});
