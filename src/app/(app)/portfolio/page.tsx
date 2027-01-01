import { Layers } from "lucide-react";
import { requireWs } from "@/lib/page";
import { portfolio } from "@/domain/brands";
import { Card, CardTitle, Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Brand Portfolio" };

const n = (x: number) => x.toLocaleString("en-GB");
const pct = (x: number | null) => (x === null ? "–" : `${(x * 100).toFixed(1)}%`);

export default async function PortfolioPage() {
  const { user } = await requireWs();
  const { brands, totals } = await portfolio(user.id);
  const stats: [string, string][] = [["Brands", n(brands.length)], ["Published (30 d)", n(totals.published30d)], ["Engagement rate", pct(totals.engagementRate)], ["Tracked clicks", n(totals.clicks30d)],
    ["Conversions", n(totals.conversions30d)], ["Revenue", totals.revenue30d.toFixed(2)], ["AI cost", `$${totals.aiCost30d.toFixed(2)}`], ["Active missions", n(totals.activeMissions)]];
  return (
    <>
      <PageHeader title="Brand Portfolio" subtitle="All brands you manage, side by side. Each brand stays isolated: its accounts, content, memory, budgets and analytics are separate. Last 30 days, real stored data only." />
      <Card className="mb-4">
        <CardTitle icon={<Layers size={20} />} title="Portfolio totals" />
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{stats.map(([k, v]) => <div key={k} className="rounded-[12px] border border-line p-3"><dt className="text-xs text-muted">{k}</dt><dd className="tile-figure font-extrabold">{v}</dd></div>)}</dl>
        <p className="mt-2 text-xs text-muted">Revenue is summed as recorded, in each brand's own currency.</p>
      </Card>
      <Card>
        <CardTitle title="By brand" subtitle="Switch brands with the workspace menu at the top." />
        {brands.length ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1.5">Brand</th><th className="text-right">Accounts</th><th className="text-right">Published</th><th className="text-right">Engagement</th><th className="text-right">Clicks</th><th className="text-right">Conversions</th><th className="text-right">Revenue</th><th className="text-right">AI cost</th><th className="text-right">Missions</th></tr></thead>
          <tbody>{brands.map((b) => <tr key={b.workspaceId} className="border-t border-line"><td className="py-2 font-semibold">{b.name}</td><td className="text-right">{b.accounts}</td><td className="text-right">{b.published30d}</td><td className="text-right">{pct(b.engagementRate)}</td><td className="text-right">{b.clicks30d}</td><td className="text-right">{b.conversions30d}</td><td className="text-right">{b.revenue30d.toFixed(2)}</td><td className="text-right">${b.aiCost30d.toFixed(2)}</td><td className="text-right">{b.activeMissions}</td></tr>)}</tbody>
        </table></div> : <Empty title="No brands yet" />}
      </Card>
    </>
  );
}
