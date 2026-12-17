import { DateTime } from "luxon";
import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { q } from "@/lib/db";
import { buildDailyReport } from "@/domain/reports";

// Builds (or rebuilds) the report for a past local date from stored real data.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "report", 30, 3600);
  const b = await body(req, z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }));
  const date = b.date ?? DateTime.now().setZone(ws.timezone).toISODate()!;
  const data = await buildDailyReport(ws.id, ws.timezone, date);
  await q(`INSERT INTO growth_reports(workspace_id, report_date, data) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, report_date) DO UPDATE SET data=EXCLUDED.data, created_at=now()`, [ws.id, date, JSON.stringify(data)]);
  return { date };
});
