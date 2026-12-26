import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronDown, FlaskConical, Wand2 } from "lucide-react";
import { q1 } from "@/lib/db";
import { requireWs } from "@/lib/page";
import { agentKey, getCustom, listCustom, listKnowledge, overlapReport, recentRuns, versions } from "@/agents/custom";
import { getPlan, openPlans } from "@/agents/planner";
import { listTests, testState } from "@/agents/tests";
import { Refresh } from "../workflows/controls";
import { PlanPage } from "./plan";
import { PlanBox } from "./plan-forms";
import { TestResult } from "./tests";
import { improvementOf } from "@/agents/evolve";
import { Improve } from "./improve";
import { Feedback } from "./improve-forms";
import { ownMemory } from "@/agents/own-memory";
import { ForgetWork, Memory } from "./memory-forms";
import { Tests } from "./test-forms";
import { catalogueFor } from "@/agents/custom-catalogue";
import { listTools } from "@/agents/custom-tools";
import { atLeast } from "@/lib/roles";
import { Tools } from "./tools";
import { catalogue as modelCatalogue } from "@/ai/gateway";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { AgentActions, AgentEditor, Creator, ImportAgent, KnowledgeForm, Playground, RemoveDoc, Rollback } from "./forms";

export const metadata = { title: "Agent Builder" };
const TONE = { active: "ok", draft: "muted", archived: "muted" } as const, STATE = { active: "On", draft: "Off", archived: "Archived" } as const;
const MAY = { read: "It only looks things up", draft: "It looks things up and prepares drafts", ask: "It asks you before it changes anything", brand: "It works at the level you gave your team" } as const;
/** What is needed now stands open; the rest is one tap away. */
const Fold = ({ title, about, children }: { title: string; about: string; children: ReactNode }) => (
  <details className="card group p-4 sm:p-5"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden"><span className="min-w-0 flex-1"><h2 className="text-lg font-semibold">{title}</h2><span className="block text-sm text-muted">{about}</span></span><ChevronDown aria-hidden size={20} className="shrink-0 text-muted transition-transform group-open:rotate-180" /></summary><div className="mt-4">{children}</div></details>);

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
  const [vers, docs, runs, memory] = sel ? await Promise.all([versions(ws.id, sel.id), listKnowledge(ws.id, sel.id), recentRuns(ws.id, sel.id), ownMemory(ws.id, sel.id)]) : [[], [], [], null];
  const lists = (
    <ul className="divide-y divide-line text-sm">{agents.map((a) => (
      <li key={a.id}><Link href={`/builder?a=${a.id}`} className="flex min-h-14 items-center gap-3 py-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-[9px] text-base" style={{ background: `${a.color}22`, border: `1px solid ${a.color}66` }} aria-hidden>{a.icon}</span>
        <span className="min-w-0 flex-1"><b className="block truncate font-medium">{a.name}</b><span className="block truncate text-muted">{a.config.role}</span></span>
        <Badge tone={TONE[a.status]}>{STATE[a.status]}</Badge></Link></li>))}</ul>);
  if (!sel) return (
    <>
      <PageHeader title="Agent Builder" subtitle="Say what should happen. Torch builds the agent, tests it and shows it to you before it starts." action={<Link href="/builder?v=tools" className="text-sm font-medium text-ember">Your tools</Link>} />
      <div className="max-w-3xl space-y-8">
        {manage && <section><PlanBox />
          {plans.length > 0 && <ul className="mt-3 divide-y divide-line text-sm">{plans.map((x) => <li key={x.id}><Link href={`/builder?p=${x.id}`} className="flex min-h-11 items-center gap-2 py-2"><span className="min-w-0 flex-1 truncate">{x.request}</span><Badge tone={x.status === "ready" ? "ok" : x.status === "failed" ? "bad" : "muted"}>{x.status === "ready" ? "Look at it" : x.status === "failed" ? "Failed" : "Writing"}</Badge></Link></li>)}</ul>}
          <p className="mt-3 text-sm">Or <Link href="/templates" className="text-ember">add a ready-made agent</Link>.</p></section>}
        <section><h2 className="text-xl font-semibold">Your agents</h2>{agents.length ? lists : <p className="mt-1 text-muted">None yet.</p>}</section>
        <div className="space-y-2">
          <Fold title="Fill in an agent yourself" about="Torch helps with a first draft"><Creator tools={tools} models={models} /></Fold>
          <Fold title="Add an agent from a file" about="It arrives switched off"><ImportAgent /></Fold>
          <Fold title="What no agent of yours can do" about="Rules that Torch enforces">
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Publish, spend money or manage other agents.</li>
              <li>Send or change something sensitive without your approval of exactly that, unless you gave that freedom on the Team page.</li>
              <li>Get around its limits by asking another agent.</li>
              <li>Use more than its own AI limit, on top of the limit of your brand.</li>
              <li>Work on after the emergency stop, or after you archive it.</li>
            </ul>
          </Fold>
        </div>
      </div>
    </>
  );
  const overlap = overlapReport(sel.config), waiting = (await q1<{ n: number }>(`SELECT count(*)::int n FROM agent_approvals WHERE workspace_id=$1 AND agent=$2 AND status='pending'`, [ws.id, agentKey(sel.id)]))!.n;
  const testing = state?.last?.status === "queued" || state?.last?.status === "running", next = sel.status === "archived" ? "It is archived and does nothing." : sel.status === "active" ? null : testing ? "Its tests are running." : tests.length && !state!.passed ? "It is off. It has to pass its tests, then you can switch it on." : "It is off. Switch it on when you are happy with it.";
  return (
    <>
      <PageHeader title={sel.name} subtitle={sel.config.role} action={<Link href="/builder" className="text-sm font-medium text-ember">All agents</Link>} />
      <div className="max-w-4xl space-y-4">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid size-11 shrink-0 place-items-center rounded-[12px] text-xl" style={{ background: `${sel.color}22`, border: `1px solid ${sel.color}80` }} aria-hidden>{sel.icon}</span>
              <div className="min-w-0 flex-1 text-sm"><b className="block font-medium">{MAY[sel.config.autonomy]}</b><span className="text-muted">@{sel.handle} · version {sel.current_version} · updated {fmtDate(sel.updated_at, ws.timezone)}</span></div>
              <Badge tone={TONE[sel.status]}>{STATE[sel.status]}</Badge>
            </div>
            {next && <p className="mt-3">{next}</p>}{waiting > 0 && <p className="mt-3"><Link href="/approvals" className="text-ember">{waiting === 1 ? "One request waits" : `${waiting} requests wait`} for your decision</Link></p>}
            {overlap.some((o) => o.verdict === "redundant") ? <p className="mt-3 text-warn">It only repeats what {overlap.filter((o) => o.verdict === "redundant").map((o) => o.name).join(" and ")} already can. Give it other work or knowledge, or ask {overlap.find((o) => o.verdict === "redundant")!.name} instead.</p> : overlap.length > 0 && <p className="mt-2 text-sm text-muted">It shares some tools with {overlap.map((o) => o.name).join(", ")}. That is fine.</p>}
            <AgentActions agent={{ id: sel.id, handle: sel.handle, name: sel.name, status: sel.status }} />{manage && sel.status !== "archived" && <p className="mt-3 text-sm"><Link href={`/templates?share=agent:${sel.id}`} className="text-ember">Share it with other businesses</Link></p>}
          </Card>
          <Fold title="Its work, tools and limits" about={`${sel.config.tools.length} tool${sel.config.tools.length === 1 ? "" : "s"}. Every change is a new version`}>
            <AgentEditor key={`${sel.id}:${sel.current_version}`} agent={{ id: sel.id, handle: sel.handle, name: sel.name, icon: sel.icon, color: sel.color, config: sel.config }} tools={tools} models={models} /></Fold>
          <Card><CardTitle icon={<FlaskConical size={20} />} title="Tests" subtitle="Messages it must handle well. An agent with tests is activated after this version passed them. Tests only look things up." />
            {testing && <Refresh every={3000} />}{tests.length > 0 && <div className="mb-3"><TestResult run={state!.last} worse={state!.worse} /></div>}
            {sel.status === "active" && tests.length > 0 && !state!.passed && <p className="mb-2 text-sm text-warn">The version in use has not passed its tests.</p>}
            {manage && <Tests agentId={sel.id} tests={tests} mark={sel.pass_mark} busyNow={testing} />}</Card>
          <Card><CardTitle icon={<Wand2 size={20} />} title="Better version" subtitle="Torch learns from bad answers and failed tests. It also looks by itself after three bad answers. Nothing changes until you decide." />
            {better?.status === "writing" && <Refresh every={3000} />}<Improve agentId={sel.id} x={better} manage={manage} /></Card>
          <Fold title="Try it" about="Uses your AI model. It only looks things up here">
            <Playground id={sel.id} versions={vers.map((v) => v.version)} current={sel.current_version} /></Fold>
          <Fold title="What it knows" about={docs.length ? `${docs.length} document${docs.length === 1 ? "" : "s"}` : "Give it your facts, so it does not have to guess"}>
            {docs.length ? <ul className="mb-3 space-y-1 text-sm">{docs.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 truncate">{d.title}</span><span className="text-xs text-muted">{d.chars.toLocaleString()} chars · {d.chunks} parts</span><RemoveDoc id={sel.id} docId={d.id} /></li>)}</ul> : <p className="mb-3 text-sm text-muted">No documents yet.</p>}
            <KnowledgeForm id={sel.id} /></Fold>
          <Fold title="What it remembers" about={!memory!.on ? "Off" : memory!.notes.length ? `${memory!.notes.length} thing${memory!.notes.length === 1 ? "" : "s"}. It learns by itself` : "It learns by itself from your decisions and its work"}>
            <Memory agentId={sel.id} name={sel.name} on={memory!.on} days={memory!.days} work={memory!.work} manage={manage} notes={memory!.notes.map((n) => ({ id: n.id, kind: n.kind, content: n.content, times: n.times }))} /></Fold>
          <Fold title="Version history" about={`${vers.length} version${vers.length === 1 ? "" : "s"}. You can go back`}>
            <ul className="space-y-1.5 text-sm">{vers.map((v) => <li key={v.version} className="flex flex-wrap items-center gap-2"><b>v{v.version}</b><span className="min-w-0 flex-1 truncate text-muted">{v.note ?? "Saved"} · {v.config.tools.length} tools · {fmtDate(v.created_at, ws.timezone)}</span>
              {v.version === sel.current_version ? <Badge tone="ok">current</Badge> : <Rollback id={sel.id} version={v.version} />}</li>)}</ul></Fold>
          <Fold title="Recent work" about={runs.length ? `Last on ${fmtDate(runs[0]!.created_at, ws.timezone)}` : "Nothing yet"}>
            {runs.length ? <ul className="space-y-2 text-sm">{runs.map((r) => <li key={r.id} className="border-b border-white/5 pb-2 last:border-0"><div className="flex flex-wrap items-center gap-2"><Badge tone={r.status === "ok" ? "ok" : "bad"}>{r.trigger}</Badge><span className="text-xs text-muted">v{r.version} · {fmtDate(r.created_at, ws.timezone)}{r.tokens ? ` · ${r.tokens} tokens` : ""}{r.tools_used.length ? ` · tools: ${r.tools_used.join(", ")}` : ""}</span></div>
              <p className="mt-1 truncate">{r.input}</p>{r.error && <p className="text-xs text-bad">{r.error}</p>}{r.output && <details><summary className="cursor-pointer py-1">Its answer{r.latency_ms ? ` (${Math.max(1, Math.round(r.latency_ms / 1000))} s)` : ""}</summary><p className="whitespace-pre-wrap">{r.output}</p></details>}{manage && r.status === "ok" && <Feedback runId={r.id} value={r.feedback} />}{manage && <div className="mt-2"><ForgetWork agentId={sel.id} runId={r.id} /></div>}</li>)}</ul> : <p className="text-sm text-muted">No runs yet.</p>}</Fold>
      </div>
    </>
  );
}
