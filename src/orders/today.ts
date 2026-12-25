import { q, q1 } from "@/lib/db";
import { listOrders, type OrderRow } from "./orders";
import { reorderList } from "./stock";

/** The work of the day, from real records. Practice orders are listed with a label but never counted. */
export async function today(workspaceId: string, tz: string) {
  const [orders, chats, low, day] = await Promise.all([
    listOrders(workspaceId, "open"),
    q<{ id: string; name: string; last: string | null; since: Date; practice: boolean }>(`SELECT t.id, COALESCE(c.name, c.phone, c.email, 'Customer') name, m.body "last", t.waiting_since since, COALESCE(m.simulated, false) practice FROM inbox_threads t JOIN contacts c ON c.id=t.contact_id LEFT JOIN LATERAL (SELECT body, simulated FROM inbox_messages WHERE thread_id=t.id AND direction='in' ORDER BY at DESC LIMIT 1) m ON true WHERE t.workspace_id=$1 AND t.waiting_since IS NOT NULL AND t.status<>'closed' ORDER BY t.waiting_since LIMIT 100`, [workspaceId]),
    reorderList(workspaceId), q1<{ d: string; soon: string }>(`SELECT to_char((now() AT TIME ZONE $1)::date,'YYYY-MM-DD') d, to_char((now() AT TIME ZONE $1)::date + 3,'YYYY-MM-DD') soon`, [tz]),
  ]);
  const d = day!.d, making = orders.filter((o) => o.status === "confirmed" || o.status === "paid"), needsDeposit = (o: OrderRow) => o.status === "confirmed" && Number(o.deposit) > 0 && Number(o.received) < Number(o.deposit);
  const groups = {
    late: making.filter((o) => o.ready_by && o.ready_by < d),
    soon: making.filter((o) => o.ready_by && o.ready_by >= d && o.ready_by <= day!.soon),
    deposit: making.filter((o) => needsDeposit(o) && !(o.ready_by && o.ready_by <= day!.soon)),
    ready: orders.filter((o) => o.status === "ready"),
    answer: orders.filter((o) => o.status === "new"),
  };
  const real = <T extends { test: boolean }>(l: T[]) => l.filter((x) => !x.test), sums = new Map<string, number>();
  for (const o of real(orders)) if (o.invoice_id && Number(o.owed) > 0) sums.set(o.currency, (sums.get(o.currency) ?? 0) + Number(o.owed));
  return { day: d, chats, low, groups, count: { chats: chats.filter((c) => !c.practice).length, making: real(making).length, late: real(groups.late).length, ready: real(groups.ready).length, deposit: real(making.filter(needsDeposit)).length }, owed: [...sums].map(([currency, amount]) => ({ currency, amount })) };
}
