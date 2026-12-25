import { q, q1 } from "@/lib/db";
import { getBilling, listPlans } from "./plans";

/** The owner's view of the money from plans. Every number comes from real invoices and recorded payments; nothing is estimated. */
export async function planReport() {
  const b = await getBilling(); if (!b) return null;
  const list = b.is_on ? await listPlans() : []; // first: it turns new payments into time
  const PAID = `subscription_periods p JOIN invoices i ON i.id=p.invoice_id JOIN workspaces w ON w.id=p.workspace_id`;
  // One line for each business, also when it paid ahead or its paid time starts after its free days.
  const recurring = await q<{ currency: string; monthly: string; businesses: number }>(`SELECT currency, round(sum(monthly)) monthly, count(*)::int businesses FROM (SELECT DISTINCT ON (p.workspace_id) i.currency, i.total::numeric / p.months monthly FROM ${PAID} JOIN subscriptions s ON s.workspace_id=p.workspace_id WHERE i.status='paid' AND p.ends_at > now() AND s.comp_since IS NULL ORDER BY p.workspace_id, p.starts_at) x GROUP BY 1 ORDER BY 1`);
  // Who had paid time 30 days ago, and has none now, not even the grace days.
  const churn = (await q1<{ had: number; left: number }>(`WITH had AS (SELECT DISTINCT p.workspace_id FROM ${PAID} WHERE i.status='paid' AND p.starts_at <= now() - interval '30 days' AND p.ends_at > now() - interval '30 days')
    SELECT count(*)::int had, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM subscription_periods p JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=had.workspace_id AND i.status='paid' AND p.ends_at + make_interval(days => $1) > now()) AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.workspace_id=had.workspace_id AND (s.comp_since IS NOT NULL OR s.free_until > now())))::int "left" FROM had`, [b.grace_days]))!;
  const outstanding = await q<{ id: string; business: string; number: string; currency: string; owed: string; due_on: string | null; late: number }>(`SELECT i.id, w.name business, i.number, i.currency, i.total-i.received owed, to_char(i.due_on,'YYYY-MM-DD') due_on, GREATEST(0, (now() AT TIME ZONE w.timezone)::date - i.due_on) late FROM ${PAID} WHERE i.status IN ('sent','part_paid') ORDER BY i.due_on LIMIT 200`);
  const payments = await q<{ id: string; invoice_id: string; business: string; number: string; amount: string; refunded: string; currency: string; source: string; auto: boolean; status: string; at: Date }>(`SELECT y.id, y.invoice_id, w.name business, i.number, CASE WHEN y.status='failed' THEN y.expected ELSE y.amount END amount, y.refunded, y.currency, y.source, y.auto, y.status, COALESCE(y.paid_at, y.created_at) at FROM ${PAID} JOIN payments y ON y.invoice_id=i.id WHERE y.status IN ('confirmed','review') OR (y.auto AND y.status IN ('failed','pending')) ORDER BY at DESC LIMIT 100`);
  const received = await q<{ currency: string; amount: string }>(`SELECT y.currency, sum(y.amount-y.refunded) amount FROM ${PAID} JOIN payments y ON y.invoice_id=i.id WHERE y.status='confirmed' AND y.paid_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`);
  const soon = Date.now() + 30 * 864e5;
  const renewals = list.filter((p) => p.state !== "comp" && p.state !== "ended" && +p.until <= soon).sort((x, y) => +x.until - +y.until);
  return { recurring, churn, outstanding, payments, received, renewals, list };
}
