import { DateTime } from "luxon";
import { q, q1, tx } from "@/lib/db";
import { notify } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { plain } from "@/lib/minor";
import { biggestChange, shareOf, workOut, type Cost, type Figures } from "@/lib/profit";
import { cell } from "./records";

/**
 * One month of the business: sold, collected, owed, owing and earned. Only saved records; test invoices and test payments never count.
 * A sale belongs to the month its invoice was first sent and a bill to the month it arrived, whenever they are paid. Pay and commission
 * count when they are paid. Only the owner sees this: it holds what goods cost and what is still to be paid to staff.
 */
type Ws = { id: string; timezone: string };
export type ItemProfit = { name: string; currency: string; units: number; sales: number; cost: number };
export type Report = { month: string; /** The month is not over yet. */ open: boolean; figures: Figures[]; items: ItemProfit[]; tracksCost: boolean; shared: boolean };
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
export const thisMonth = (tz: string, at = new Date()) => DateTime.fromJSDate(at, { zone: tz }).toFormat("yyyy-MM");
export const monthPlus = (month: string, n: number) => DateTime.fromISO(`${month}-01`, { zone: "UTC" }).plus({ months: n }).toFormat("yyyy-MM");
export const isMonth = (m: string | undefined, tz: string): m is string => Boolean(m && MONTH.test(m) && m <= thisMonth(tz));

// Money kept from a cancelled or refunded sale is all that is left of it. The other sales count in full, less what was given back.
const NET = `(CASE WHEN i.status IN ('cancelled','refunded') THEN i.received ELSE i.total END - i.refunded)`;
const FIRST = `(SELECT min(v.sent_at) FROM invoice_versions v WHERE v.invoice_id=i.id)`;
const REAL = `i.workspace_id=$1 AND i.kind='invoice' AND NOT i.test AND i.status<>'draft'`;
// A sale from a shop or typed in by hand. Paid invoices are saved there too, and an invoice can be made for such a sale: both count once.
const SHOP = `o.workspace_id=$1 AND o.status='paid' AND o.external_ref NOT LIKE 'invoice:%' AND NOT EXISTS (SELECT 1 FROM invoices x WHERE x.workspace_id=$1 AND x.source_type='order' AND x.source_id=o.id AND x.kind='invoice' AND NOT x.test AND x.status NOT IN ('draft','cancelled'))`;

export async function monthReport(ws: Ws, month: string, at = new Date()): Promise<Report> {
  if (!isMonth(month, ws.timezone)) throw new AppError("INVALID", "Choose a month that has started", 422);
  const start = DateTime.fromISO(`${month}-01`, { zone: ws.timezone }), end = start.plus({ months: 1 }), open = end.toJSDate() > at, today = DateTime.fromJSDate(at, { zone: ws.timezone });
  // `to` and `until` are the first moment and day that no longer count.
  const from = start.toJSDate(), to = open ? at : end.toJSDate(), first = start.toISODate()!, until = (open ? today.plus({ days: 1 }) : end).toISODate()!, span = [ws.id, from, to], days = [ws.id, first, until];
  type N = { currency: string; n: string };
  const [sold, shop, paid, owed, out, own, bills, oweBills, owePay, oweComm, goods, tracks] = await Promise.all([
    q<N & { tax: string }>(`SELECT i.currency, sum(${NET})::text n, COALESCE(sum(round(v.tax::numeric * ${NET} / NULLIF(v.total,0))),0)::text tax FROM invoices i JOIN invoice_versions v ON v.invoice_id=i.id AND v.version=i.sent_version WHERE ${REAL} AND ${FIRST} >= $2 AND ${FIRST} < $3 GROUP BY 1`, span),
    q<N>(`SELECT o.currency, round(sum(o.total)*100)::text n FROM commerce_orders o WHERE ${SHOP} AND o.occurred_at >= $2 AND o.occurred_at < $3 GROUP BY 1`, span),
    q<N>(`SELECT p.currency, sum(p.amount-p.refunded)::text n FROM payments p WHERE p.workspace_id=$1 AND p.status='confirmed' AND p.mode<>'test' AND NOT EXISTS (SELECT 1 FROM invoices t WHERE t.id=p.invoice_id AND t.test) AND p.paid_at >= $2 AND p.paid_at < $3 GROUP BY 1`, span),
    q<N & { late: string }>(`SELECT currency, sum(n)::text n, COALESCE(sum(late),0)::text late FROM (SELECT i.currency, i.total-g.got n, (SELECT sum(p.amount) FROM invoice_parts(i.plan, i.total, g.got, i.due_on) p WHERE p.due < $3::date) late FROM invoices i CROSS JOIN LATERAL (SELECT COALESCE(sum(p.amount),0)::bigint got FROM payments p WHERE p.invoice_id=i.id AND p.status='confirmed' AND p.paid_at < $2) g
        WHERE ${REAL} AND i.status IN ('sent','part_paid','paid') AND ${FIRST} < $2 AND i.total > g.got) x GROUP BY 1`, [ws.id, to, open ? today.toISODate() : until]),
    q<N>(`SELECT currency, sum(amount)::text n FROM expenses WHERE workspace_id=$1 AND removed_at IS NULL AND spent_on >= $2 AND spent_on < $3 GROUP BY 1`, days),
    q<N & { name: string }>(`SELECT currency, category AS name, sum(amount)::text n FROM expenses WHERE workspace_id=$1 AND removed_at IS NULL AND bill_id IS NULL AND spent_on >= $2 AND spent_on < $3 GROUP BY 1, 2`, days),
    q<{ currency: string; category: string; amount: string; billed_on: string; months: number }>(`SELECT currency, category, amount, to_char(billed_on,'YYYY-MM-DD') billed_on, months FROM bills WHERE workspace_id=$1 AND removed_at IS NULL AND billed_on < $3 AND date_trunc('month', billed_on) + make_interval(months => months) > $2::date`, days),
    q<N>(`SELECT currency, sum(n)::text n FROM (SELECT b.currency, b.amount - COALESCE((SELECT sum(e.amount) FROM expenses e WHERE e.bill_id=b.id AND e.removed_at IS NULL AND e.spent_on < $2),0) n FROM bills b WHERE b.workspace_id=$1 AND b.removed_at IS NULL AND b.billed_on < $2) x GROUP BY 1`, [ws.id, until]),
    q<N>(`SELECT s.currency, sum(s.net)::text n FROM payslips s LEFT JOIN payroll_payments p ON p.id=s.payment_id WHERE s.workspace_id=$1 AND s.voided_at IS NULL AND NOT s.skipped AND s.approved_at < $2 AND (p.id IS NULL OR p.paid_on >= $3) GROUP BY 1`, [ws.id, to, until]),
    q<N>(`SELECT currency, sum(n)::text n FROM (SELECT e.currency, sum(e.amount) n FROM commission_entries e LEFT JOIN commission_payouts p ON p.id=e.payout_id WHERE e.workspace_id=$1 AND e.status='approved' AND COALESCE(e.decided_at, e.created_at) < $2 AND (p.id IS NULL OR p.paid_on >= $3) GROUP BY e.currency, e.seller_id HAVING sum(e.amount) > 0) x GROUP BY 1`, [ws.id, to, until]),
    // An old sale without a cost takes the one saved in Stock now. Discounts are shared over the items.
    q<ItemProfit & { cost: string | null; sales: string; units: string }>(`SELECT i.currency, l.name, sum(l.quantity)::text units, sum(round(l.quantity*l.unit_price*(1 - CASE WHEN o.subtotal>0 THEN o.discount::numeric/o.subtotal ELSE 0 END)))::text sales, sum(l.quantity*COALESCE(l.unit_cost, k.cost))::text AS cost
        FROM invoices i JOIN open_orders o ON o.invoice_id=i.id AND NOT o.test JOIN open_order_items l ON l.order_id=o.id LEFT JOIN product_variants k ON k.id=l.variant_id WHERE ${REAL} AND i.status IN ('sent','part_paid','paid') AND ${FIRST} >= $2 AND ${FIRST} < $3 AND COALESCE(l.unit_cost, k.cost) IS NOT NULL GROUP BY 1, 2`, span),
    q1<{ yes: boolean }>(`SELECT EXISTS (SELECT 1 FROM product_variants WHERE workspace_id=$1 AND cost IS NOT NULL) yes`, [ws.id]),
  ]);
  const spent = [...own.map((x) => ({ currency: x.currency, name: x.name, amount: Number(x.n) })), ...bills.map((b) => ({ currency: b.currency, name: b.category, amount: shareOf(Number(b.amount), b.billed_on, b.months, month) }))].filter((x) => x.amount > 0);
  const of = (l: N[], c: string) => Number(l.find((x) => x.currency === c)?.n ?? 0), items = goods.map((g) => ({ name: g.name, currency: g.currency, units: Number(g.units), sales: Number(g.sales), cost: Number(g.cost) }));
  const tracksCost = tracks!.yes, seen = [...new Set([sold, shop, paid, owed, out, spent, oweBills, owePay, oweComm].flatMap((l) => l.map((x) => x.currency)))];
  const figures = seen.map((currency) => {
    const s = of(sold, currency) + of(shop, currency), tax = Number(sold.find((x) => x.currency === currency)?.tax ?? 0), here = items.filter((x) => x.currency === currency);
    return workOut({ currency, sold: s, tax, collected: of(paid, currency) + of(shop, currency), owed: of(owed, currency), late: Number(owed.find((x) => x.currency === currency)?.late ?? 0), paidOut: of(out, currency), owe: { bills: of(oweBills, currency), pay: of(owePay, currency), commission: of(oweComm, currency) },
      goods: here.reduce((n, x) => n + x.cost, 0), uncosted: tracksCost ? Math.max(0, s - tax - here.reduce((n, x) => n + x.sales, 0)) : 0, tracksCost, spent: spent.filter((x) => x.currency === currency).map((x): Cost => ({ name: x.name, amount: x.amount })) });
  }).filter((f) => f.sold || f.collected || f.owed || f.paidOut || f.costs.length || f.stockBought || f.ownerTook || f.owe.bills || f.owe.pay || f.owe.commission).sort((a, b) => b.sold + b.collected + b.paidOut - a.sold - a.collected - a.paidOut || a.currency.localeCompare(b.currency));
  return { month, open, figures, items: items.sort((a, b) => b.sales - b.cost - a.sales + a.cost || a.name.localeCompare(b.name)), tracksCost, shared: bills.some((b) => b.months > 1) };
}

/** Compares finished months only: a month that is not over always looks worse. */
export function changed(now: Report, before: Report, currency: string) {
  const a = now.figures.find((f) => f.currency === currency), b = before.figures.find((f) => f.currency === currency);
  return now.open || !a || !b ? null : biggestChange(a, b);
}
/** What the report said when it was made, so a later change to that month is not silent. */
export const savedReport = (ws: string, month: string) => q1<{ data: Report; created_at: Date }>(`SELECT data, created_at FROM month_reports WHERE workspace_id=$1 AND month=$2`, [ws, `${month}-01`]);

export async function reportCsv(ws: Ws, month: string) {
  const r = await monthReport(ws, month), rows: unknown[][] = [["Month", "Currency", "Line", "Amount"]];
  for (const f of r.figures) {
    const add = (line: string, n: number) => rows.push([month, f.currency, line, plain(n)]);
    add("Sold", f.sold); add("Tax on invoices", -f.tax); add("Cost of goods sold", -f.goods); for (const c of f.costs) add(c.name, -c.amount); add("Earned", f.earned);
    add("Collected", f.collected); add("Paid out", -f.paidOut); add("Goods bought, a cost when sold", f.stockBought); add("Taken by the owner", f.ownerTook); add("Customers owe", f.owed); add("Bills to pay", f.owe.bills); add("Approved pay not paid", f.owe.pay); add("Approved commission not paid", f.owe.commission);
  }
  return `\ufeff${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** Hourly: from 7 in the morning on the 1st, last month's report, once. Later days catch up after downtime. */
export async function reportTick(at = new Date()) {
  let n = 0;
  for (const w of await q<Ws>(`SELECT id, timezone FROM workspaces WHERE status='ACTIVE'`)) {
    const local = DateTime.fromJSDate(at, { zone: w.timezone }); if (local.day === 1 && local.hour < 7) continue;
    const month = monthPlus(local.toFormat("yyyy-MM"), -1); if (await savedReport(w.id, month)) continue;
    const r = await monthReport(w, month, at); if (!r.figures.length) continue;
    n += await tx(async (c) => {
      if (!(await q1(`INSERT INTO month_reports(workspace_id, month, data) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1 ok`, [w.id, `${month}-01`, JSON.stringify(r)], c))) return 0;
      // Everyone in the business reads notifications, so this one holds no figure.
      await notify({ workspaceId: w.id, severity: "success", kind: "report", message: `The money report for ${DateTime.fromISO(`${month}-01`).setLocale("en-GB").toFormat("LLLL")} is ready. Open Money, Report.`, entityType: "report" }, c); return 1;
    });
  }
  return n;
}
