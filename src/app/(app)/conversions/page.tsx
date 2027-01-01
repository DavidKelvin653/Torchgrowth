import { MousePointerClick, Webhook } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { env } from "@/lib/env";
import { conversionStats } from "@/domain/conversions";
import { Badge, Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { ConversionForm, LinkForm } from "./forms";

export const metadata = { title: "Conversion Analytics" };

export default async function ConversionsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { ws } = await requireWs();
  const days = [7, 30, 90].includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 30;
  const s = await conversionStats(ws.id, days);
  const campaigns = await q<{ id: string; name: string }>(`SELECT id, name FROM campaigns WHERE workspace_id=$1 ORDER BY created_at DESC`, [ws.id]);
  const products = await q<{ id: string; name: string; purchase_url: string | null }>(`SELECT id, name, purchase_url FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND url_confirmed_at IS NOT NULL`, [ws.id]);
  const base = env().APP_BASE_URL.replace(/\/$/, "");
  return (
    <>
      <PageHeader title="Conversion Analytics" subtitle={`First-party tracking: Torch short links count clicks (no IP addresses or personal data), and you or your shop record sales. Last ${days} days.`} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Tracked links", String(s.links.length)], ["Human clicks", String(s.links.reduce((n, l) => n + l.human_clicks, 0))], ["Sales recorded", String(s.totals.conversions)], ["Revenue recorded", s.totals.revenue.toLocaleString("en-GB")]].map(([l, v]) => (
          <div key={l} className="card p-4"><p className="tile-figure font-extrabold">{v}</p><p className="mt-1 text-sm text-muted">{l}</p></div>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card>
          <CardTitle icon={<MousePointerClick size={20} />} title="Links" subtitle="Conversion rate = sales ÷ human clicks (link previews and bots excluded)." />
          {s.links.length ? (
            <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-muted"><tr><th className="py-1.5">Link</th><th>Platform</th><th>Clicks</th><th>Human</th><th>Sales</th><th>Conv. rate</th><th>Revenue</th></tr></thead>
              <tbody className="divide-y divide-line">{s.links.map((l) => (
                <tr key={l.id}><td className="py-1.5"><b>{l.label || l.code}</b><br /><code className="text-xs text-muted">{base}/r/{l.code}</code></td><td>{l.platform ?? "—"}</td><td>{l.clicks}</td><td>{l.human_clicks}</td><td>{l.conversions}</td>
                  <td>{l.conversionRate === null ? "—" : `${(l.conversionRate * 100).toFixed(1)}%`}</td><td>{l.revenue === null ? "—" : l.revenue.toLocaleString("en-GB")}</td></tr>
              ))}</tbody></table></div>
          ) : <Empty title="No tracked links yet">Create one, then use it in your posts instead of the raw shop link.</Empty>}
          {s.totals.unattributed > 0 && <p className="mt-2 text-xs text-muted">{s.totals.unattributed} sale(s) recorded without a link.</p>}
        </Card>
        <div className="space-y-4">
          <Card><CardTitle title="Create a tracked link" /><LinkForm products={products.map((p) => ({ id: p.id, name: p.name, url: p.purchase_url! }))} campaigns={campaigns} /></Card>
          <Card><CardTitle title="Record a conversion" subtitle="From your shop, app store or sign-up dashboard (e.g. Selar). Your site can also send them through the signed webhook." /><ConversionForm codes={s.links.map((l) => ({ code: l.code, label: l.label || l.code }))} campaigns={campaigns} /></Card>
          <Card>
            <CardTitle icon={<Webhook size={20} />} title="Automatic sales (webhook)" action={env().CONVERSION_WEBHOOK_SECRET ? <Badge tone="ok">enabled</Badge> : <Badge tone="warn">off</Badge>} />
            <p className="text-sm text-muted [overflow-wrap:anywhere]">If your shop can send signed webhooks, set <code>CONVERSION_WEBHOOK_SECRET</code> on the server and POST JSON <code>{`{"workspaceId","ref","occurredAt","amount","currency","linkCode"}`}</code> to <code className="break-all">{base}/api/webhooks/conversions</code> with header <code>X-Torch-Signature: sha256=&lt;HMAC of body&gt;</code>. Workspace ID: <code className="break-all">{ws.id}</code></p>
          </Card>
        </div>
      </div>
    </>
  );
}
