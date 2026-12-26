import { q1 } from "@/lib/db";

/** Real records of the last 30 days. Practice chats, practice bookings, tests and examples never count. */
export type Numbers = { wrote: number; wishes: number; booked: number; came: number; won: number; orders: number };
export const salesNumbers = async (workspaceId: string) => (await q1<Numbers>(`SELECT
  (SELECT count(DISTINCT t.contact_id)::int FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id WHERE t.workspace_id=$1 AND m.direction='in' AND NOT m.simulated AND m.at > now() - interval '30 days') wrote,
  (SELECT count(*)::int FROM sales_wants WHERE workspace_id=$1 AND NOT practice AND created_at > now() - interval '30 days') wishes,
  (SELECT count(*)::int FROM bookings WHERE workspace_id=$1 AND NOT practice AND status<>'cancelled' AND created_at > now() - interval '30 days') booked,
  (SELECT count(*)::int FROM bookings WHERE workspace_id=$1 AND NOT practice AND status='came' AND starts_at > now() - interval '30 days') came,
  (SELECT count(*)::int FROM deals WHERE workspace_id=$1 AND stage='won' AND closed_at > now() - interval '30 days') won,
  (SELECT count(*)::int FROM open_orders WHERE workspace_id=$1 AND NOT test AND sample_name IS NULL AND status IN ('confirmed','paid','ready','delivered') AND created_at > now() - interval '30 days') orders`, [workspaceId]))!;
