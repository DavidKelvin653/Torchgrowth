import { z } from "zod";
import { authed, limit } from "@/lib/api";
import { requireWorkspace } from "@/lib/workspace";
import { exportCsv } from "@/payments/records";

/** A normal link, so the brand comes in the address; membership is checked as always. */
export const GET = authed(async ({ req, user }) => {
  const p = req.nextUrl.searchParams, ws = await requireWorkspace(user.id, p.get("ws")), what = z.enum(["invoices", "payments", "expenses"]).parse(p.get("what"));
  await limit(user, "export", 30, 3600);
  return new Response(await exportCsv(ws.id, what), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${what}-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
});
