import { q1 } from "@/lib/db";
import { requireWs } from "@/lib/page";
import { PageHeader } from "@/components/ui";
import { getPack } from "@/orders/packs";
import { contactsOf, picksOf } from "../data";
import { OrderForm } from "../ui";

export const metadata = { title: "New order" };
export default async function NewOrder({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { ws } = await requireWs(), t = (await searchParams).t;
  const th = t && /^[0-9a-f-]{36}$/.test(t) ? await q1<{ id: string; contact_id: string }>(`SELECT id, contact_id FROM inbox_threads WHERE workspace_id=$1 AND id=$2`, [ws.id, t]) : null;
  return <><PageHeader title="New order" subtitle="The customer checks the summary and confirms it. Then their items are set aside." /><OrderForm picks={await picksOf(ws.id)} contacts={await contactsOf(ws.id)} contactId={th?.contact_id ?? null} threadId={th?.id ?? null} percent={(await getPack(ws.id))?.depositPercent ?? 0} /></>;
}
