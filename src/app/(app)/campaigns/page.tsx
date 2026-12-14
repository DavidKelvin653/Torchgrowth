import Link from "next/link";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { Badge, Button, Card, Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Campaigns" };
const ST: Record<string, "ok" | "warn" | "bad" | "muted" | "info"> = { ACTIVE: "ok", PAUSED: "warn", DRAFT: "info", STOPPED: "muted", NEEDS_REAUTHORIZATION: "bad" };
const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function CampaignsPage() {
  const { ws } = await requireWs();
  const rows = await q<{ id: string; name: string; status: string; weekdays: number[]; local_time: string; timezone: string; approval_mode: string; product_ids: string[]; account: string | null; is_mock: boolean; done: number; next_at: Date | null }>(
    `SELECT c.*, sc.display_name AS account, sc.provider='mock' AS is_mock,
       (SELECT count(*)::int FROM occurrences o WHERE o.campaign_id=c.id AND o.state='DONE') AS done
       FROM campaigns c JOIN social_connections sc ON sc.id=c.connection_id WHERE c.workspace_id=$1 ORDER BY c.created_at DESC`, [ws.id]);
  return (
    <>
      <PageHeader title="Campaigns" subtitle="Organic recurring posting. Each campaign publishes to one confirmed account, on the days and time you authorize." action={<Button asChild variant="primary"><Link href="/campaigns/new">+ New campaign</Link></Button>} />
      {rows.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {rows.map((c) => (
            <Link key={c.id} href={`/campaigns/${c.id}`}>
              <Card className="h-full hover:border-muted">
                <div className="flex items-start justify-between gap-2"><p className="font-bold">{c.name}</p><Badge tone={ST[c.status] ?? "muted"}>{c.status.replace("_", " ").toLowerCase()}</Badge></div>
                <p className="mt-1 text-sm text-muted">{c.weekdays.length === 7 ? "Daily" : c.weekdays.map((d) => DAYS[d]).join(", ")} at {c.local_time} ({c.timezone}) · {c.approval_mode === "AUTO" ? "automatic (pre-authorized)" : "each post needs approval"}</p>
                <p className="mt-1 text-sm">{c.account}{c.is_mock && <Badge tone="warn" className="ml-1">MOCK</Badge>} · {c.product_ids.length} product(s) · {c.done} published</p>
              </Card>
            </Link>
          ))}
        </div>
      ) : <Empty title="No campaigns yet">Create one to post on a recurring schedule, for example every day at 09:00 Africa/Lagos.</Empty>}
    </>
  );
}
