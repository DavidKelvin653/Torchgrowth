import Link from "next/link";
import { Lightbulb, TrendingUp } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { listFindings } from "@/domain/bots/runtime";
import { Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { FindingsList } from "@/components/findings";
import { ProposalCard } from "@/components/proposal-card";
import { OpButton } from "@/components/op-button";
import { listProposals } from "@/domain/proposals";
import { proposalView } from "@/lib/proposal-view";

export const metadata = { title: "Opportunities" };

export default async function OpportunitiesPage() {
  const { ws } = await requireWs();
  const ranked = (await listProposals(ws.id)).filter((p) => p.origin === "radar");
  const opps = await listFindings(ws.id, { kinds: ["best_time", "best_angle", "trend_match", "calendar_gap", "converting_link", "emerging_topic", "unanswered_question", "top_post", "experiment_ready"] });
  const trends = await q<{ topic: string; score: string; source: string; captured_at: Date; examples: { title?: string }[] }>(
    `SELECT DISTINCT ON (topic) topic, score, source, captured_at, examples FROM trend_topics WHERE workspace_id=$1 AND captured_at > now() - interval '7 days' ORDER BY topic, captured_at DESC`, [ws.id]);
  trends.sort((a, b) => Number(b.score) - Number(a.score));
  return (
    <>
      <PageHeader title="Opportunities" subtitle="Ranked from your own records and tracking bots. Each one comes with a prepared mission." action={<OpButton path="/api/proposals" method="PUT" body={{}} size="md" variant="primary">Scan now</OpButton>} />
      <section aria-label="Ranked opportunities" className="mb-8">{ranked.length ? ranked.map((p) => <ProposalCard key={p.id} p={proposalView(p)} />) : <Empty title="No opportunities with enough evidence yet">Torch looks for quiet customers, abandoned carts, products bought together, repeated requests, near-page-one searches and partner potential. It scans every six hours.</Empty>}</section>
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card>
          <CardTitle icon={<Lightbulb size={20} />} title="Signals from your bots" subtitle="Mark them done when acted on, or dismiss." />
          <FindingsList items={opps} empty="No opportunities yet. Turn on the Opportunity, Trends and Feedback bots in Tracking Bots." />
        </Card>
        <Card>
          <CardTitle icon={<TrendingUp size={20} />} title="Trending topics (7 days)" subtitle="From YouTube's official most-popular chart for your region." />
          {trends.length ? (
            <ul className="divide-y divide-line text-sm">{trends.slice(0, 20).map((t) => (
              <li key={t.topic} className="py-2"><div className="flex justify-between gap-2"><b>{t.topic}</b><span className="text-xs text-muted">score {Number(t.score).toFixed(1)}</span></div>
                <p className="text-xs text-muted">{t.examples.slice(0, 2).map((e) => e.title).join(" · ")}</p><p className="text-[11px] text-muted">{t.source} · {fmtDate(t.captured_at, ws.timezone)}</p></li>
            ))}</ul>
          ) : <p className="text-sm text-muted">No trend data. The Trends bot needs a connected YouTube account (<Link href="/connections" className="text-ember underline">connect</Link>), then turn it on in <Link href="/bots" className="text-ember underline">Tracking Bots</Link>.</p>}
        </Card>
      </div>
    </>
  );
}
