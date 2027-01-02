import { authed, wsOf } from "@/lib/api";
import { campaignRows, channels, currencyOf, dailyNumbers, sumDays } from "@/growth/screens";

// A cell that starts like a formula is written as text, so that a sheet never runs it.
const cell = (v: string | number | null) => { const s = v === null ? "" : typeof v === "number" ? String(Math.round(v * 100) / 100) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** The figures of Analytics & Reports as a file for Excel or Sheets. */
export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user), days = [7, 30, 90].includes(Number(req.nextUrl.searchParams.get("days"))) ? Number(req.nextUrl.searchParams.get("days")) : 30, cur = await currencyOf(ws.id), [d, c, r] = await Promise.all([dailyNumbers(ws, days, cur), channels(ws, days, cur), campaignRows(ws, days)]), now = d.slice(days), t = sumDays(now);
  const lines: (string | number | null)[][] = [["Report", `Last ${days} days`, `Amounts in ${cur}`], [], ["Revenue", "Spend", "Clicks", "Conversions", "Conversion rate %", "ROAS"], [t.revenue, t.spend, t.clicks, t.conversions, t.rate === null ? null : t.rate * 100, t.roas], [],
    ["Channel", "Revenue", "Spend", "Clicks", "Conversions"], ...c.map((x) => [x.name, x.revenue, x.spend, x.clicks, x.conversions]), [], ["Campaign", "Currency", "Status", "Spend", "Revenue", "Clicks", "Conversions", "ROAS"], ...r.filter((x) => !x.practice).map((x) => [x.name, x.currency, x.state, x.spend, x.revenue, x.clicks, x.conversions, x.roas]), [],
    ["Day", "Reach", "Clicks", "Leads", "Sales", "Conversions", "Revenue", "Spend"], ...now.map((x) => [x.day, x.reach, x.clicks, x.leads, x.sales, x.conversions, x.revenue, x.spend])];
  return new Response(`\ufeff${lines.map((l) => l.map(cell).join(",")).join("\r\n")}\r\n`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="torch-report-${days}-days.csv"`, "cache-control": "no-store" } });
});
