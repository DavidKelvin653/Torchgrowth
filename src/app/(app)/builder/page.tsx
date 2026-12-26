import Link from "next/link";
import { BookOpen, FlaskConical, History, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import { requireWs } from "@/lib/page";
import { getCustom, listCustom, listKnowledge, overlapReport, recentRuns, versions } from "@/agents/custom";
import { PACKS, packConfig } from "@/agents/packs";
import { getPlan, openPlans } from "@/agents/planner";
import { listTests, testState } from "@/agents/tests";
import { Refresh } from "../workflows/controls";
import { PlanPage } from "./plan";
import { PlanBox } from "./plan-forms";
import { TestResult } from "./tests";
import { improvementOf } from "@/agents/evolve";
import { Improve } from "./improve";
import { Feedback } from "./improve-forms";
import { Tests } from "./test-forms";
import { Packs } from "./packs";
import { catalogueFor } from "@/agents/custom-catalogue";
import { listTools } from "@/agents/custom-tools";
import { atLeast } from "@/lib/roles";
import { Tools } from "./tools";
import { catalogue as modelCatalogue } from "@/ai/gateway";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { AgentActions, AgentEditor, Creator, ImportAgent, KnowledgeForm, Playground, RemoveDoc, Rollback } from "./forms";

export const metadata = { title: "Agent Builder" };
const TONE = { active: "ok", draft: "warn", archived: "muted" } as const;

export default async function Builder({ searchParams }: { searchParams: Promise<{ a?: string; v?: string; p?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  if (sp.v === "tools") return (
    <>
      <PageHeader title="Your tools" subtitle="Connect another service with one web address. Your agents can then look things up there, or ask you before they change something." action={<Link href="/builder" className="text-sm font-medium text-ember">Back to Agent Builder</Link>} />
      <Tools tools={await listTools(ws.id)} manage={atLeast(ws.role, "manager")} />
    </>
  );
  const tools = await catalogueFor(ws.id), manage = atLeast(ws.role, "manager");
  if (sp.p && /^[0-9a-f-]{36}$/.test(sp.p)) { const p = await getPlan(ws.id, sp.p).catch(() => null); return <><PageHeader title={p?.workflow_id ? "Change to a workflow" : "Your plan"} action={<Link href="/builder" className="text-sm font-medium text-ember">Agent Builder</Link>} />{p ? <PlanPage p={p} tools={tools} ws={ws.id} manage={manage} /> : <Empty title="This plan is not there">Plans are kept for 90 days.</Empty>}</>; }
  const agents = await listCustom(ws.id), plans = await openPlans(ws.id);
  const models = (await modelCatalogue(ws.id).catch(() => [])).map((m) => ({ ref: m.ref, label: `${m.model} · ${m.provider.label}${m.builtin ? " · built-in" : ""}`, available: m.available }));
  const sel = sp.a && /^[0-9a-f-]{36}$/.test(sp.a) ? await getCustom(ws.id, sp.a).catch(() => null) : null;
  const [tests, state, better] = sel ? await Promise.all([listTests(ws.id, sel.id), testState(ws.id, sel.id), improvementOf(ws.id, sel.id)]) : [[], null, null];
  const [vers, docs, runs] = sel ? await Promise.all([versions(ws.id, sel.id), listKnowledge(ws.id, sel.id), recentRuns(ws.id, sel.id)]) : [[], [], []];
  return (
    <>
      <PageHeader title="Agent Builder" subtitle="Create your own Torch agents in plain language. They run on your AI Engine under the same Guardian rules as the built-in team: no publishing, no spending, sensitive actions wait for your approval." action={<Link href="/builder?v=tools" className="text-sm font-medium text-ember">Your tools</Link>} />
      <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          {manage && <Card><CardTitle icon={<Wand2 size={20} />} title="Say what you want" subtitle="Torch plans the agent, its workflows and its tests. You look at it before anything is made." /><PlanBox />
            {plans.length > 0 && <ul className="mt-3 divide-y divide-line text-sm">{plans.map((x) => <li key={x.id}><Link href={`/builder?p=${x.id}`} className="flex items-center gap-2 py-2"><span className="min-w-0 flex-1 truncate">{x.request}</span><Badge tone={x.status === "ready" ? "ok" : x.status === "failed" ? "bad" : "muted"}>{x.status === "ready" ? "Look at it" : x.status === "failed" ? "Failed" : "Writing"}</Badge></Link></li>)}</ul>}</Card>}
          <Card><CardTitle icon={<Wand2 size={20} />} title="Describe only an agent" subtitle="Torch fills in the form; nothing is saved until you review it." /><Creator tools={tools} models={models} /></Card>
          <Card>
            <CardTitle icon={<Sparkles size={20} />} title="Your agents" />
            {agents.length ? <ul className="space-y-1.5 text-sm">{agents.map((a) => (
              <li key={a.id}><Link href={`/builder?a=${a.id}`} className={`flex items-center gap-2 rounded-[10px] px-2 py-1.5 hover:bg-white/5 ${sel?.id === a.id ? "bg-white/5" : ""}`}>
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] text-base" style={{ background: `${a.color}22`, border: `1px solid ${a.color}66` }} aria-hidden>{a.icon}</span>
                <span className="min-w-0 flex-1"><b className="block truncate">{a.name}</b><span className="block truncate text-xs text-muted">@{a.handle} · v{a.current_version} · {a.docs} docs · {a.runs} runs</span></span>
                <Badge tone={TONE[a.status]}>{a.status}</Badge></Link></li>))}</ul>
              : <Empty title="No custom agents yet">Describe one above, or import an exported agent below.</Empty>}
          </Card>
          <Card><CardTitle title="Industry starters" subtitle="Add one as a draft, teach it your facts, test it, then activate it." /><Packs packs={PACKS.map((p) => ({ id: p.id, industry: p.industry, role: p.role, teach: p.teach, agent: { handle: p.handle, name: p.name, icon: p.icon, color: p.color, config: packConfig(p) }, have: agents.find((a) => a.handle === p.handle)?.id ?? null }))} /></Card>
          <Card><CardTitle title="Import an agent" subtitle="A file exported from Agent Builder (torch-agent-export/1). Imports arrive as drafts." /><ImportAgent /></Card>
          <Card>
            <CardTitle icon={<ShieldCheck size={20} />} title="Guardian rules for custom agents" />
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Tools come from a restricted catalogue: never publishing, spending or managing other agents.</li>
              <li>Draft tools create drafts only; sensitive tools create approval requests you decide.</li>
              <li>Each agent has its own token/cost limit on top of the brand budget, and the daily action limit.</li>
              <li>An agent that only repeats a built-in agent cannot be activated: mention that agent instead.</li>
              <li>The emergency stop and archiving stop them immediately. Every change is versioned and audited.</li>
            </ul>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          {sel ? (() => {
            const overlap = overlapReport(sel.config);
            return (
              <>
                <Card>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="grid size-11 shrink-0 place-items-center rounded-[12px] text-xl" style={{ background: `${sel.color}22`, border: `1px solid ${sel.color}80` }} aria-hidden>{sel.icon}</span>
                    <div className="min-w-0 flex-1"><b className="block truncate text-lg">{sel.name}</b><span className="text-xs text-muted">@{sel.handle} · version {sel.current_version} · updated {fmtDate(sel.updated_at, ws.timezone)}</span></div>
                    <Badge tone={TONE[sel.status]}>{sel.status}</Badge>
                  </div>
                  <p className="mt-2 text-sm text-muted">{sel.config.role}</p>
                  {overlap.length > 0 && <div className="mt-2 text-sm"><p className="font-semibold">Overlap with built-in agents</p><ul className="mt-1 space-y-0.5">{overlap.map((o) => <li key={o.agent}><Badge tone={o.verdict === "redundant" ? "bad" : "warn"}>{o.verdict}</Badge> {o.name}: {o.toolCover}% of tools, {o.keywordCover}% of routing words</li>)}</ul></div>}
                  <AgentActions agent={{ id: sel.id, handle: sel.handle, name: sel.name, status: sel.status }} />
                </Card>
                <Card><CardTitle title="Configuration" subtitle="Saving creates a new version; earlier versions stay available for rollback." />
                  <AgentEditor key={`${sel.id}:${sel.current_version}`} agent={{ id: sel.id, handle: sel.handle, name: sel.name, icon: sel.icon, color: sel.color, config: sel.config }} tools={tools} models={models} /></Card>
                <Card><CardTitle icon={<FlaskConical size={20} />} title="Tests" subtitle="Messages it must handle well. An agent with tests is activated after this version passed them. Tests only look things up." />
                  {(state?.last?.status === "queued" || state?.last?.status === "running") && <Refresh every={3000} />}{tests.length > 0 && <div className="mb-3"><TestResult run={state!.last} worse={state!.worse} /></div>}
                  {sel.status === "active" && tests.length > 0 && !state!.passed && <p className="mb-2 text-sm text-warn">The version in use has not passed its tests.</p>}
                  {manage && <Tests agentId={sel.id} tests={tests} mark={sel.pass_mark} busyNow={state?.last?.status === "queued" || state?.last?.status === "running"} />}</Card>
                <Card><CardTitle icon={<Wand2 size={20} />} title="Better version" subtitle="Torch learns from bad answers and failed tests. It also looks by itself after three bad answers. Nothing changes until you decide." />
                  {better?.status === "writing" && <Refresh every={3000} />}<Improve agentId={sel.id} x={better} manage={manage} /></Card>
                <Card><CardTitle icon={<FlaskConical size={20} />} title="Testing playground" subtitle="Runs on your AI Engine (counts against budgets). Only read tools run here; draft and approval tools are listed but not executed." />
                  <Playground id={sel.id} versions={vers.map((v) => v.version)} current={sel.current_version} /></Card>
                <Card><CardTitle icon={<BookOpen size={20} />} title="Knowledge base" subtitle="Text the agent may cite. Searched with Postgres full-text search; nothing leaves your database except the excerpts sent to your model." />
                  {docs.length ? <ul className="mb-3 space-y-1 text-sm">{docs.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 truncate">{d.title}</span><span className="text-xs text-muted">{d.chars.toLocaleString()} chars · {d.chunks} parts</span><RemoveDoc id={sel.id} docId={d.id} /></li>)}</ul> : <p className="mb-3 text-sm text-muted">No documents yet.</p>}
                  <KnowledgeForm id={sel.id} /></Card>
                <Card><CardTitle icon={<History size={20} />} title="Version history" />
                  <ul className="space-y-1.5 text-sm">{vers.map((v) => <li key={v.version} className="flex flex-wrap items-center gap-2"><b>v{v.version}</b><span className="min-w-0 flex-1 truncate text-muted">{v.note ?? "Saved"} · {v.config.tools.length} tools · {fmtDate(v.created_at, ws.timezone)}</span>
                    {v.version === sel.current_version ? <Badge tone="ok">current</Badge> : <Rollback id={sel.id} version={v.version} />}</li>)}</ul></Card>
                <Card><CardTitle title="Recent runs" subtitle="Playground, Arena, Team/Debate and consultations." />
                  {runs.length ? <ul className="space-y-2 text-sm">{runs.map((r) => <li key={r.id} className="border-b border-white/5 pb-2 last:border-0"><div className="flex flex-wrap items-center gap-2"><Badge tone={r.status === "ok" ? "ok" : "bad"}>{r.trigger}</Badge><span className="text-xs text-muted">v{r.version} · {fmtDate(r.created_at, ws.timezone)}{r.tokens ? ` · ${r.tokens} tokens` : ""}{r.tools_used.length ? ` · tools: ${r.tools_used.join(", ")}` : ""}</span></div>
                    <p className="mt-1 truncate">{r.input}</p>{r.error && <p className="text-xs text-bad">{r.error}</p>}{r.output && <details><summary className="cursor-pointer py-1">Its answer{r.latency_ms ? ` (${Math.max(1, Math.round(r.latency_ms / 1000))} s)` : ""}</summary><p className="whitespace-pre-wrap">{r.output}</p></details>}{manage && r.status === "ok" && <Feedback runId={r.id} value={r.feedback} />}</li>)}</ul> : <p className="text-sm text-muted">No runs yet.</p>}</Card>
              </>
            );
          })() : <Card><Empty title="Choose or create an agent">Custom agents join the Arena (@mention them by name), Team and Debate, and can be consulted by the built-in agents. Each is tested in the playground before you activate it.</Empty></Card>}
        </div>
      </div>
    </>
  );
}
