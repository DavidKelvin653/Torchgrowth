import Link from "next/link";
import { requireWs } from "@/lib/page";
import { rulesText, SegmentRules } from "@/domain/customers";
import { listApprovals } from "@/agents/guardian";
import { agentName, proposalView } from "@/lib/proposal-view";
import { listProposals } from "@/domain/proposals";
import { fmtMetric, METRIC_LABEL, primaryCurrency } from "@/domain/metrics";
import { getPolicy, LEVEL_INFO } from "@/agents/autonomy";
import { ProposalCard } from "@/components/proposal-card";
import { OpButton } from "@/components/op-button";
import { TOOLS } from "@/agents/tools";
import "@/agents/tools-ops";
import { toolTitles } from "@/agents/custom-tools";
import { q } from "@/lib/db";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { Decide } from "./decide";
import { openQuestions } from "@/workflows/service";
import { atLeast } from "@/lib/roles";
import { Questions } from "../workflows/controls";

export const metadata = { title: "Decisions" };

/** What is approved, in full. A message to a partner is shown as the letter it is. */
function What({ tool, input }: { tool: string; input: unknown }) {
  const x = input as { to?: string; subject?: string; body?: string; shares?: string[]; name?: string; website?: string; answers?: string[]; mode?: string };
  if (tool === "partner_send" && x.body) return <div className="mt-2 space-y-1 text-sm"><p>To {x.to}</p><p className="font-semibold">{x.subject}</p><p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words">{x.body}</p>{x.shares?.length ? <p><b>It tells them:</b> {x.shares.join(", ")}</p> : null}<p className="text-muted">Costs nothing.</p></div>;
  if (tool === "infarate_offer" && x.answers) return <div className="mt-2 space-y-1 text-sm"><p>{x.name}, {x.website}{x.mode === "test" ? " (Infarate's test mode)" : ""}</p><ul className="list-disc pl-5">{x.answers.map((a) => <li key={a}>{a}</li>)}</ul><p className="text-muted">Costs nothing.</p></div>;
  if (/^(mail|wa)_send_group$/.test(tool)) { const r = SegmentRules.safeParse((input as { rules?: unknown }).rules); return <div className="mt-2 space-y-1 text-sm"><p>To {r.success ? rulesText(r.data) : "a group"}. Only people who agreed to get messages.</p>{x.subject && <p className="font-semibold">{x.subject}</p>}{x.body && <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words">{x.body}</p>}{(x as { template?: string }).template && <p>With your approved template {(x as { template?: string }).template}</p>}</div>; }
  // Everything else as words. The exact input stays one tap away, because that is what the approval is bound to.
  const words = (k: string) => { const w = k.replace(/Id$/, "").replace(/([A-Z])/g, " $1").replaceAll("_", " ").toLowerCase(); return w[0]!.toUpperCase() + w.slice(1); };
  const rows = Object.entries((input ?? {}) as Record<string, unknown>).filter(([, v]) => v !== null && v !== "" && !(typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(v)));
  const text = (v: unknown): string => (typeof v === "boolean" ? (v ? "Yes" : "No") : Array.isArray(v) ? v.map(text).join(", ") : v && typeof v === "object" ? Object.entries(v).map(([k, y]) => `${words(k)}: ${text(y)}`).join(", ") : String(v));
  return <div className="mt-2 text-sm">{rows.length > 0 && <dl className="space-y-1">{rows.map(([k, v]) => <div key={k}><dt className="inline font-medium">{words(k)}: </dt><dd className="inline whitespace-pre-wrap break-words">{text(v)}</dd></div>)}</dl>}
    <details className="mt-1"><summary className="cursor-pointer py-1 text-muted">Exact request</summary><code className="block break-all text-xs text-muted">{JSON.stringify(input)}</code></details></div>;
}

export default async function ApprovalsPage() {
  const { ws } = await requireWs();
  const all = await listApprovals(ws.id, "all");
  const pending = all.filter((a) => a.status === "pending");
  const proposals = await listProposals(ws.id, "all");
  const open = proposals.filter((p) => ["pending", "revision"].includes(p.status)), decided = proposals.filter((p) => !["pending", "revision", "expired"].includes(p.status));
  const [currency, policy, own] = await Promise.all([primaryCurrency(ws.id), getPolicy(ws.id), toolTitles(ws.id)]);
  const running = await q<{ id: string; title: string; status: string; tokens: string; cap: number }>(`SELECT m.id, m.title, m.status, m.max_tokens_per_run cap, COALESCE((SELECT sum(input_tokens+output_tokens) FROM ai_usage u WHERE u.mission_id=m.id AND u.created_at >= COALESCE(m.run_started_at, m.created_at)),0)::text tokens FROM missions m WHERE m.workspace_id=$1 AND m.status IN ('planning','active','paused') ORDER BY m.updated_at DESC LIMIT 10`, [ws.id]);
  const drafts = await q<{ id: string; caption: string; provider: string; agent: string; created_at: Date }>(
    `SELECT p.id, left(r.caption, 120) caption, c.provider, r.generator->>'agent' agent, p.created_at FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections c ON c.id=p.connection_id
      WHERE p.workspace_id=$1 AND p.status IN ('DRAFT','AWAITING_APPROVAL') AND r.generator ? 'agent' ORDER BY p.created_at DESC LIMIT 30`, [ws.id]);
  return (
    <>
      <PageHeader title="Decisions" subtitle="Approving runs exactly what is shown, once." action={<Link href="/team" className="text-sm font-medium text-ember">Autonomy: {LEVEL_INFO[policy.level].label}</Link>} />
      {atLeast(ws.role, "manager") && <Questions items={(await openQuestions(ws.id)).map((x) => ({ id: x.id, runId: x.run_id, name: x.name, title: x.title, unclear: x.status === "unclear", question: x.question }))} />}
      <section aria-label="Ready for your review" className="mb-8"><h2 className="text-xl font-semibold">Ready for your review{open.length > 0 && <span className="text-muted"> {open.length}</span>}</h2>
        {open.length ? open.map((p) => <ProposalCard key={p.id} p={proposalView(p)} />) : <Empty title="No proposals waiting">Your agents add prepared work here. <Link href="/opportunities" className="text-ember">Scan for opportunities</Link></Empty>}
      </section>
      {running.length > 0 && <section className="mb-8"><h2 className="text-xl font-semibold">Running now</h2><ul className="mt-1 divide-y divide-line">{running.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-3 py-3"><Link href={`/missions?m=${m.id}`} className="min-w-0 flex-1 basis-60"><b className="block truncate font-medium">{m.title}</b><span className="text-sm text-muted">{Number(m.tokens).toLocaleString("en-GB")} of {m.cap.toLocaleString("en-GB")} tokens this run</span></Link>
          <OpButton path={`/api/missions/${m.id}`} body={{ action: m.status === "paused" ? "resume" : "pause" }}>{m.status === "paused" ? "Resume" : "Pause"}</OpButton></li>))}</ul></section>}
      <Card className="mb-4">
        <CardTitle title={`Agent actions waiting (${pending.length})`} />
        {pending.length ? <ul className="space-y-2.5">{pending.map((a) => (
          <li key={a.id} className="rounded-[12px] border border-warn/40 bg-warn/5 p-3">
            <p className="flex flex-wrap items-center gap-2 text-sm"><b>{TOOLS[a.tool]?.title ?? own[a.tool] ?? a.tool}</b><span className="text-muted">requested by {agentName(a.agent)} · {fmtDate(a.requested_at, ws.timezone)}</span></p>
            <What tool={a.tool} input={a.input} />
            {a.conversation_id && <Link href={`/?c=${a.conversation_id}`} className="mt-1 inline-block text-xs text-ember underline">See the conversation</Link>}
            {/\(in the workflow "/.test(a.reason ?? "") && <p className="mt-1 text-sm">{a.reason}</p>}
            <Decide id={a.id} />
          </li>
        ))}</ul> : <Empty title="Nothing waiting">Agents' sensitive actions (schedule changes, scheduling posts) appear here.</Empty>}
      </Card>
      <Card className="mb-4">
        <CardTitle title={`Agent drafts to review (${drafts.length})`} subtitle="Posts created by agents. Open one to approve, edit or cancel it." />
        {drafts.length ? <ul className="space-y-1.5">{drafts.map((d) => (
          <li key={d.id}><Link href={`/posts/${d.id}`} className="flex min-w-0 items-center gap-2 rounded-[10px] border border-line p-2.5 text-sm hover:border-ember/50">
            <Badge>{d.provider}</Badge><span className="min-w-0 flex-1 truncate">{d.caption}</span><span className="shrink-0 text-xs text-muted">{agentName(d.agent)}</span></Link></li>
        ))}</ul> : <p className="text-sm text-muted">No agent drafts waiting.</p>}
      </Card>
      {decided.length > 0 && <Card className="mb-4"><CardTitle title="Proposal results" subtitle="Where a proposal targeted a number, Torch measures it again after 14 days. A change after approval is not proof of cause." />
        <ul className="divide-y divide-line text-sm">{decided.slice(0, 25).map((p) => (
          <li key={p.id} id={p.id} className="py-2.5"><span className="flex flex-wrap items-center gap-2"><Badge tone={p.status === "executed" ? "ok" : p.status === "failed" ? "bad" : "muted"}>{p.status === "executed" ? "approved" : p.status}</Badge><b className="font-medium">{p.title}</b>{p.decided_by === "autonomy:executive" && <Badge tone="info">started by autonomy</Badge>}</span>
            <span className="text-muted">{p.metric && p.baseline !== null ? `${METRIC_LABEL[p.metric]}: ${fmtMetric(p.metric, Number(p.baseline), currency)} before, ${p.measured_at ? `${fmtMetric(p.metric, p.measured === null ? null : Number(p.measured), currency)} after` : "measuring"}. ` : ""}{String((p.result as { error?: string; summary?: string } | null)?.error ?? (p.result as { summary?: string } | null)?.summary ?? p.owner_note ?? "")}</span></li>))}</ul></Card>}
      <Card>
        <CardTitle title="Action history" />
        {all.filter((a) => a.status !== "pending").length ? <ul className="space-y-1.5 text-sm">{all.filter((a) => a.status !== "pending").slice(0, 40).map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2"><Badge tone={a.status === "executed" ? "ok" : a.status === "failed" ? "bad" : "muted"}>{a.status}</Badge><span>{TOOLS[a.tool]?.title ?? own[a.tool] ?? a.tool}</span><span className="text-xs text-muted">{agentName(a.agent)} · {fmtDate(a.decided_at ?? a.requested_at, ws.timezone)}</span>
            {a.status === "failed" && a.result ? <span className="text-xs text-bad">{String((a.result as { error?: string }).error ?? "")}</span> : null}</li>
        ))}</ul> : <p className="text-sm text-muted">No decisions yet.</p>}
      </Card>
    </>
  );
}
