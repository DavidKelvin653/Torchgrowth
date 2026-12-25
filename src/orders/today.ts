import { q, q1 } from "@/lib/db";
import { owed as left } from "@/payments/invoices";
import { listDocs, openPromises, toReview } from "@/payments/records";
import { listOrders, type OrderRow } from "./orders";
import { reorderList } from "./stock";

/** The work of the day, from real records. Practice orders are listed with a label but never counted. */
export async function today(workspaceId: string, tz: string) {
  const [orders, chats, low, day, docs, review, promises, decide, unclear] = await Promise.all([
    listOrders(workspaceId, "open"),
    q<{ id: string; name: string; last: string | null; since: Date; practice: boolean }>(`SELECT t.id, COALESCE(c.name, c.phone, c.email, 'Customer') name, m.body "last", t.waiting_since since, COALESCE(m.simulated, false) practice FROM inbox_threads t JOIN contacts c ON c.id=t.contact_id LEFT JOIN LATERAL (SELECT body, simulated FROM inbox_messages WHERE thread_id=t.id AND direction='in' ORDER BY at DESC LIMIT 1) m ON true WHERE t.workspace_id=$1 AND t.waiting_since IS NOT NULL AND t.status<>'closed' ORDER BY t.waiting_since LIMIT 100`, [workspaceId]),
    reorderList(workspaceId), q1<{ d: string; soon: string }>(`SELECT to_char((now() AT TIME ZONE $1)::date,'YYYY-MM-DD') d, to_char((now() AT TIME ZONE $1)::date + 3,'YYYY-MM-DD') soon`, [tz]),
    listDocs(workspaceId, "open"), toReview(workspaceId), openPromises(workspaceId),
    q<{ title: string; n: number }>(`SELECT title, count(*) OVER ()::int n FROM (SELECT title, rank FROM proposals WHERE workspace_id=$1 AND status='pending' AND expires_at > now() UNION ALL SELECT reason, 1e9 FROM agent_approvals WHERE workspace_id=$1 AND status='pending' AND expires_at > now()) x ORDER BY rank DESC LIMIT 3`, [workspaceId]),
    q1<{ n: number }>(`SELECT count(*)::int n FROM outbound_messages WHERE workspace_id=$1 AND status='unclear' AND queued_at > now() - interval '2 days'`, [workspaceId]),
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
  // An order on this page already shows its own invoice, so the same money is never listed or added up twice.
  const shown = new Set(orders.map((o) => o.invoice_id)), unpaid = docs.filter((i) => i.status !== "draft" && left(i) > 0 && !i.disputed_at && !shown.has(i.id)).sort((a, b) => (b.days_late ?? -1e6) - (a.days_late ?? -1e6));
  for (const i of real(unpaid)) sums.set(i.currency, (sums.get(i.currency) ?? 0) + left(i));
  const money = review.filter((p) => p.mode !== "test").length, s = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("#", String(n)));
  const needs = [
    ...(money ? [{ title: s(money, "Check a payment", "Check # payments"), detail: "Torch could not match it by itself", href: "/money" }] : []),
    ...(unclear!.n ? [{ title: s(unclear!.n, "Check a message", "Check # messages"), detail: "It may or may not have reached the customer", href: "/messaging?tab=inbox" }] : []),
    ...(promises.length ? [{ title: s(promises.length, "Confirm a promise to pay", "Confirm # promises to pay"), detail: promises[0]!.customer ?? promises[0]!.number, href: "/money" }] : []),
    ...(decide.length ? [{ title: s(decide[0]!.n, "Decide on a proposal", "Decide on # proposals"), detail: decide.map((x) => x.title).join(". "), href: "/approvals" }] : []),
  ];
  return { needs, unpaid, day: d, chats, low, groups, count: { chats: chats.filter((c) => !c.practice).length, making: real(making).length, late: real(groups.late).length, ready: real(groups.ready).length, deposit: real(making.filter(needsDeposit)).length }, owed: [...sums].map(([currency, amount]) => ({ currency, amount })) };
}
