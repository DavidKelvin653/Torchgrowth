import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { requireWorkspace } from "@/lib/workspace";
import { exportCsv } from "@/payments/records";
import { reportCsv, thisMonth } from "@/payments/report";
import { AppError } from "@/lib/errors";

/** A normal link, so the brand comes in the address; membership is checked as always. */
export const GET = authed(async ({ req, user }) => {
  const p = req.nextUrl.searchParams, ws = await requireWorkspace(user.id, p.get("ws")), what = z.enum(["invoices", "payments", "expenses", "report"]).parse(p.get("what"));
  await limit(user, "export", 30, 3600);
  const month = p.get("month") ?? thisMonth(ws.timezone);
  if (what === "report" && ws.role !== "owner") throw new AppError("FORBIDDEN", "Only the owner sees the report", 403);
  return new Response(what === "report" ? await reportCsv(ws, month) : await exportCsv(ws.id, what), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${what}-${what === "report" ? month : new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
});
