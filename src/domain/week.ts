import { DateTime } from "luxon";
import { q, q1 } from "@/lib/db";
import { listItems, listWants, matchItems, wishText } from "@/sales/match";
import { getSetup } from "@/sales/setup";

/**
 * The owner's week in sales: what sold, what customers asked for that is not there, visits, and what Torch did by itself.
 * Only saved records; practice, tests and simulated messages never count. No customer is named, because it is kept and other roles read it.
 */
export type Week = {
  sold: { name: string; n: number }[]; /** Kinds of items sold beyond the ones listed. */ more: number;
  /** `price`: something fits, but costs more than they said. */
  missing: { text: string; n: number; price: boolean }[];
  visits: { word: string; booked: number; came: number; missed: number; next: number } | null;
  torch: { prepared: number; approved: number; alone: number; reminders: number };
};
const SHOW = 5;

export async function weekOf(workspaceId: string, from: Date, to: Date): Promise<Week> {
  const [sold, torch, setup] = await Promise.all([
    // Every paid invoice and every shop order is one row here, so nothing is counted twice.
    q<{ name: string; n: number }>(`SELECT min(name) name, sum(n)::int n FROM (SELECT x->>'name' name, COALESCE((x->>'quantity')::numeric, 1)::int n FROM commerce_orders o CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items)='array' THEN o.items ELSE '[]' END) x WHERE o.workspace_id=$1 AND o.status='paid' AND o.occurred_at >= $2 AND o.occurred_at < $3) s
      WHERE trim(COALESCE(name,''))<>'' GROUP BY lower(trim(name)) ORDER BY 2 DESC, 1`, [workspaceId, from, to]),
    q1<Week["torch"]>(`SELECT count(*) FILTER (WHERE created_at >= $2 AND created_at < $3)::int prepared, count(*) FILTER (WHERE status='done' AND decided_by LIKE 'user:%' AND decided_at >= $2 AND decided_at < $3)::int approved,
        count(*) FILTER (WHERE status='done' AND decided_by LIKE 'system:%' AND decided_at >= $2 AND decided_at < $3)::int + (SELECT count(*)::int FROM outbound_messages WHERE workspace_id=$1 AND auto AND NOT simulated AND status IN ('sent','delivered','read') AND sent_at >= $2 AND sent_at < $3) alone,
        (SELECT count(*)::int FROM outbound_messages WHERE workspace_id=$1 AND invoice_kind='reminder' AND NOT simulated AND status IN ('sent','delivered','read') AND sent_at >= $2 AND sent_at < $3) reminders
      FROM prepared_work WHERE workspace_id=$1 AND kind<>'none' AND NOT practice`, [workspaceId, from, to]),
    getSetup(workspaceId),
  ]);
  const out: Week = { sold: sold.slice(0, SHOW), more: Math.max(0, sold.length - SHOW), missing: [], visits: null, torch: torch! };
  if (!setup) return out;
  if (setup.matching) {
    const [items, wants] = await Promise.all([listItems(workspaceId), listWants(workspaceId)]), found = new Map<string, Week["missing"][number]>();
    for (const w of items.length ? wants : []) {
      const any = { ...w.wish, max: null, currency: null }, text = wishText(setup.fields, any);
      if (w.practice || !text || matchItems(items, w.wish, setup.fields).exact.length) continue;
      const price = matchItems(items, any, setup.fields).exact.length > 0, k = `${price}${text.toLowerCase()}`, had = found.get(k);
      if (had) had.n++; else found.set(k, { text, n: 1, price });
    }
    out.missing = [...found.values()].sort((a, b) => b.n - a.n || a.text.localeCompare(b.text)).slice(0, 3);
  }
  if (setup.bookings) {
    const v = (await q1<{ booked: number; came: number; missed: number; next: number }>(`SELECT count(*) FILTER (WHERE created_at >= $2 AND created_at < $3 AND status<>'cancelled')::int booked, count(*) FILTER (WHERE status='came' AND starts_at >= $2 AND starts_at < $3)::int came,
        count(*) FILTER (WHERE status='missed' AND starts_at >= $2 AND starts_at < $3)::int missed, count(*) FILTER (WHERE status='booked' AND starts_at >= $3 AND starts_at < $4)::int next FROM bookings WHERE workspace_id=$1 AND NOT practice`, [workspaceId, from, to, DateTime.fromJSDate(to).plus({ days: 7 }).toJSDate()]))!;
    if (v.booked + v.came + v.missed + v.next) out.visits = { word: setup.booking, ...v };
  }
  return out;
}
