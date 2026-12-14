import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { CampaignForm } from "../form";

export const metadata = { title: "New campaign" };

export default async function NewCampaign() {
  const { ws } = await requireWs();
  const conns = await q<{ id: string; display_name: string | null; status: string; provider: string }>(`SELECT id, display_name, status, provider FROM social_connections WHERE workspace_id=$1 AND status <> 'DISCONNECTED'`, [ws.id]);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  return (
    <>
      <PageHeader title="New campaign" subtitle="Saved as a draft. Nothing is scheduled until you review and authorize it." />
      <CampaignForm tz={ws.timezone} connections={conns.map((c) => ({ id: c.id, name: `${c.display_name ?? "LinkedIn"}${c.provider === "mock" ? " (MOCK)" : ""}${c.status !== "ACTIVE" ? ` (${c.status.toLowerCase()})` : ""}` }))} products={products} />
    </>
  );
}
