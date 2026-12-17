import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { requireWs } from "@/lib/page";
import { listApprovals } from "@/agents/guardian";
import { AGENTS, type AgentKey } from "@/agents/registry";
import { TOOLS } from "@/agents/tools";
import "@/agents/tools-ops";
import { q } from "@/lib/db";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { Decide } from "./decide";

export const metadata = { title: "Approval Centre" };

export default async function ApprovalsPage() {
  const { ws } = await requireWs();
  const all = await listApprovals(ws.id, "all");
  const pending = all.filter((a) => a.status === "pending");
  const drafts = await q<{ id: string; caption: string; provider: string; agent: string; created_at: Date }>(
    `SELECT p.id, left(r.caption, 120) caption, c.provider, r.generator->>'agent' agent, p.created_at FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections c ON c.id=p.connection_id
      WHERE p.workspace_id=$1 AND p.status IN ('DRAFT','AWAITING_APPROVAL') AND r.generator ? 'agent' ORDER BY p.created_at DESC LIMIT 30`, [ws.id]);
  return (
    <>
      <PageHeader title="Approval Centre" subtitle="Everything the agents want to do that needs your decision. Approving runs the exact action shown, once; rejecting does nothing." />
      <Card className="mb-4">
        <CardTitle icon={<ShieldCheck size={20} />} title={`Waiting for you (${pending.length})`} />
        {pending.length ? <ul className="space-y-2.5">{pending.map((a) => (
          <li key={a.id} className="rounded-[12px] border border-warn/40 bg-warn/5 p-3">
            <p className="flex flex-wrap items-center gap-2 text-sm"><b>{TOOLS[a.tool]?.title ?? a.tool}</b><span className="text-muted">requested by {AGENTS[a.agent as AgentKey]?.name ?? a.agent} · {fmtDate(a.requested_at, ws.timezone)}</span></p>
            <code className="mt-1 block break-all text-xs text-muted">{JSON.stringify(a.input)}</code>
            {a.conversation_id && <Link href={`/?c=${a.conversation_id}`} className="mt-1 inline-block text-xs text-ember underline">See the conversation</Link>}
            <Decide id={a.id} />
          </li>
        ))}</ul> : <Empty title="Nothing waiting">Agents' sensitive actions (schedule changes, scheduling posts) appear here.</Empty>}
      </Card>
      <Card className="mb-4">
        <CardTitle title={`Agent drafts to review (${drafts.length})`} subtitle="Posts created by agents. Open one to approve, edit or cancel it." />
        {drafts.length ? <ul className="space-y-1.5">{drafts.map((d) => (
          <li key={d.id}><Link href={`/posts/${d.id}`} className="flex min-w-0 items-center gap-2 rounded-[10px] border border-line p-2.5 text-sm hover:border-ember/50">
            <Badge>{d.provider}</Badge><span className="min-w-0 flex-1 truncate">{d.caption}</span><span className="shrink-0 text-xs text-muted">{AGENTS[d.agent as AgentKey]?.name ?? d.agent}</span></Link></li>
        ))}</ul> : <p className="text-sm text-muted">No agent drafts waiting.</p>}
      </Card>
      <Card>
        <CardTitle title="Decided" />
        {all.filter((a) => a.status !== "pending").length ? <ul className="space-y-1.5 text-sm">{all.filter((a) => a.status !== "pending").slice(0, 40).map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2"><Badge tone={a.status === "executed" ? "ok" : a.status === "failed" ? "bad" : "muted"}>{a.status}</Badge><span>{TOOLS[a.tool]?.title ?? a.tool}</span><span className="text-xs text-muted">{AGENTS[a.agent as AgentKey]?.name} · {fmtDate(a.decided_at ?? a.requested_at, ws.timezone)}</span>
            {a.status === "failed" && a.result ? <span className="text-xs text-bad">{String((a.result as { error?: string }).error ?? "")}</span> : null}</li>
        ))}</ul> : <p className="text-sm text-muted">No decisions yet.</p>}
      </Card>
    </>
  );
}
