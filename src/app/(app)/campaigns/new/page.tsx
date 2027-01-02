import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { CampaignForm } from "../form";
import { PLANS } from "../templates";

export const metadata = { title: "New campaign" };

export default async function NewCampaign({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { ws } = await requireWs(), key = (await searchParams).t, plan = PLANS.find((p) => p.key === key);
  const conns = await q<{ id: string; display_name: string | null; status: string; provider: string }>(`SELECT id, display_name, status, provider FROM social_connections WHERE workspace_id=$1 AND status <> 'DISCONNECTED'`, [ws.id]);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  return (
    <>
      <PageHeader title="New campaign" subtitle="Saved as a draft. Nothing is scheduled until you review and authorize it." />
      <CampaignForm start={plan && { name: plan.name, goal: plan.goal, weekdays: [...plan.weekdays], time: plan.time, days: plan.days }} tz={ws.timezone} connections={conns.map((c) => ({ id: c.id, name: `${c.display_name ?? "LinkedIn"}${c.provider === "mock" ? " (MOCK)" : ""}${c.status !== "ACTIVE" ? ` (${c.status.toLowerCase()})` : ""}` }))} products={products} />
    </>
  );
}
