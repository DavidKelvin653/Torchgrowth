import Link from "next/link";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { choices, getRun, listRuns, listWorkflows, openQuestions, type RunView } from "@/workflows/service";
import { STARTERS } from "@/workflows/starters";
import { Badge, Empty, PageHeader, fmtDate } from "@/components/ui";
import { Editor } from "./editor";
import { PlanBox } from "../builder/plan-forms";
import { birthdaySwitch, greetingOf } from "@/domain/birthday-switch";
import { BirthdaySwitch, Hook, Questions, Refresh, RunControls, StartNow, StarterButton, Switches } from "./controls";
import { Outline, starts } from "./outline";

export const metadata = { title: "Workflows" };
const UUID = /^[0-9a-f-]{36}$/, STATUS: Record<string, ["ok" | "warn" | "bad" | "info" | "muted", string]> = { running: ["info", "Running"], waiting: ["info", "Waiting"], paused: ["warn", "Paused"], done: ["ok", "Done"], stopped: ["muted", "Ended early"], failed: ["bad", "Failed"], cancelled: ["muted", "Cancelled"], skipped: ["warn", "Failed, went on"], unclear: ["warn", "Unclear"], shown: ["muted", "Not done, only shown"], active: ["ok", "On"], draft: ["warn", "Draft"], off: ["muted", "Off"] };
const S = ({ s }: { s: string }) => <Badge tone={STATUS[s]?.[0] ?? "muted"}>{STATUS[s]?.[1] ?? s}</Badge>;
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 1)).slice(0, 4000);

export default async function Workflows({ searchParams }: { searchParams: Promise<{ w?: string; r?: string; edit?: string; new?: string }> }) {
  const { ws } = await requireWs(), sp = await searchParams, manage = atLeast(ws.role, "manager"), tz = ws.timezone, back = <Link href="/workflows" className="text-sm font-medium text-ember">All workflows</Link>;
  if (sp.r && UUID.test(sp.r)) {
    const r = await getRun(ws.id, sp.r).catch(() => null), qs = r ? (await openQuestions(ws.id)).filter((x) => x.run_id === r.id) : [];
    if (!r) return <><PageHeader title="Workflows" action={back} /><Empty title="This record is not there">Records are kept for 90 days.</Empty></>;
    const live = r.status === "running" || r.status === "waiting";
    return <><PageHeader title={r.dry ? `Try-out: ${r.name}` : r.name} subtitle={r.dry ? "Torch only looked things up. Nothing was sent or changed, and no agent was asked." : `Started ${fmtDate(r.at, tz)}, version ${r.version}`} action={<Link href={`/workflows?w=${r.workflowId}`} className="text-sm font-medium text-ember">To the workflow</Link>} />
      {live && <Refresh every={r.status === "running" ? 2000 : 8000} />}<p className="flex flex-wrap items-center gap-2"><S s={r.status} />{r.outcome}</p>{manage && !r.dry && <RunControls id={r.id} status={r.status} />}
      {manage && <Questions items={qs.map((x) => ({ id: x.id, runId: x.run_id, name: x.name, title: x.title, unclear: x.status === "unclear", question: x.question }))} />}
      <h2 className="mt-6 text-xl font-semibold">What happened</h2>
      <ol className="mt-2 max-w-3xl divide-y divide-line">{r.steps.map((s) => <li key={s.id} className="py-3"><p className="flex flex-wrap items-center gap-2"><b className="font-medium">{s.title}</b>{/\[(\d+)\]\/[^/]*$/.test(s.path) && <span className="text-sm text-muted">no. {/\[(\d+)\]\/[^/]*$/.exec(s.path)![1]}</span>}<S s={s.status} />{s.attempt > 1 && <span className="text-sm text-muted">try {s.attempt}</span>}</p>
        {s.error && <p className="text-sm text-bad">{s.error}</p>}{s.status === "waiting" && (s.approvalId ? <p className="text-sm">Waits for your approval in <Link href="/approvals" className="text-ember underline">Decisions</Link></p> : s.wakeAt && <p className="text-sm text-muted">{s.kind === "ask" ? "Waits for your answer until" : s.kind === "listen" ? "Looks again at" : "Goes on at"} {fmtDate(s.wakeAt, tz)}</p>)}
        {typeof s.output?.note === "string" && s.output.note && <p className="text-sm">{s.output.note}</p>}{typeof s.output?.summary === "string" && <p className="text-sm">{s.output.summary}</p>}{typeof s.output?.text === "string" && <p className="whitespace-pre-wrap break-words text-sm">{s.output.text}</p>}
        {(s.input !== null || s.output !== null) && <details><summary className="cursor-pointer py-1 text-sm text-muted">Details</summary>{s.input !== null && <pre className="overflow-x-auto whitespace-pre-wrap break-all text-xs">In: {show(s.input)}</pre>}{s.output !== null && <pre className="overflow-x-auto whitespace-pre-wrap break-all text-xs">Out: {show(s.output)}</pre>}</details>}</li>)}</ol>
      {!r.steps.length && <p className="text-muted">Torch starts in a moment.</p>}</>;
  }
  const all = await listWorkflows(ws.id), id = sp.w ?? sp.edit, w = id ? all.find((x) => x.id === id) : undefined;
  if (manage && (sp.new || (sp.edit && w))) return <><PageHeader title={w ? `Change ${w.name}` : "New workflow"} subtitle="Say what starts it and what happens, one step after another." action={back} /><Editor key={w?.id ?? "new"} id={w?.id ?? null} name={w?.name ?? ""} definition={w?.definition ?? null} agents={await choices(ws.id)} /></>;
  const Runs = ({ runs }: { runs: RunView[] }) => (runs.length ? <ul className="mt-1 max-w-3xl divide-y divide-line">{runs.map((r) => <li key={r.id}><Link href={`/workflows?r=${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3"><b className="min-w-0 flex-1 basis-40 font-medium">{w ? fmtDate(r.at, tz) : r.name}</b>{r.dry && <Badge>Try-out</Badge>}<S s={r.status} />{!w && <span className="text-sm text-muted">{fmtDate(r.at, tz)}</span>}{r.outcome && <span className="w-full text-sm text-muted">{r.outcome}</span>}</Link></li>)}</ul> : <p className="mt-1 text-muted">It has not run yet.</p>);
  if (w) { const agents = await choices(ws.id), name = (k: string) => agents.find((a) => a.key === k)?.name ?? "An agent that is not active", g = greetingOf(w.definition), sw = g && "hash" in g ? await birthdaySwitch(ws.id) : null; return <><PageHeader title={w.name} subtitle={w.definition.goal || undefined} action={back} />
    <p className="flex flex-wrap items-center gap-2"><S s={w.status} />{starts(w.definition.trigger)}{w.nextAt && <span className="text-muted">Next: {fmtDate(w.nextAt, tz)}</span>}</p>
    {manage && <><Switches w={{ id: w.id, status: w.status, tried: w.tried, versions: w.versions, version: w.version }} />{w.definition.trigger.kind === "webhook" && <Hook id={w.id} has={w.hasHook} />}{w.status === "active" && w.definition.trigger.kind !== "event" && w.definition.trigger.kind !== "webhook" && <StartNow id={w.id} note={w.definition.trigger.kind === "manual"} />}</>}
    {manage && g && ("hash" in g ? w.tried && <BirthdaySwitch id={w.id} on={sw?.workflow_id === w.id && sw.words_hash === g.hash} hash={g.hash} subject={g.subject} body={g.body} owner={ws.role === "owner"} /> : <p className="mt-4 max-w-xl text-sm text-muted">{g.why}</p>)}
    {manage && <details className="mt-4 max-w-xl"><summary className="cursor-pointer py-1 font-medium">Tell Torch what to change</summary><div className="pt-2"><PlanBox workflowId={w.id} label="Write the change" /></div></details>}
    <h2 className="mt-6 text-xl font-semibold">Steps</h2><p className="text-sm text-muted">{name(w.definition.agent)} does the work unless a step names another agent.</p><Outline d={w.definition} names={Object.fromEntries(agents.map((a) => [a.key, a.name]))} />
    {manage && <p className="mt-3 text-sm"><Link href={`/templates?share=${w.definition.agent.startsWith("custom:") ? w.definition.agent.replace("custom:", "agent:") : `workflow:${w.id}`}`} className="text-ember">Share it with other businesses</Link></p>}
    <h2 className="mt-6 text-xl font-semibold">Runs</h2><Runs runs={await listRuns(ws.id, w.id)} /></>; }
  const [runs, qs] = await Promise.all([listRuns(ws.id), openQuestions(ws.id)]);
  return <><PageHeader title="Workflows" subtitle="Work that Torch does step by step, by itself. You approve what it sends or changes." action={manage ? <Link href="/workflows?new=1" className="text-sm font-medium text-ember">New workflow</Link> : undefined} />
    {manage && <Questions items={qs.map((x) => ({ id: x.id, runId: x.run_id, name: x.name, title: x.title, unclear: x.status === "unclear", question: x.question }))} />}
    {manage && <div className="mb-8 max-w-xl"><PlanBox /></div>}
    {all.length ? <ul className="max-w-3xl divide-y divide-line">{all.map((x) => <li key={x.id}><Link href={`/workflows?w=${x.id}`} className="block py-3"><span className="flex flex-wrap items-center gap-2"><b className="font-medium">{x.name}</b><S s={x.status} />{x.open > 0 && <span className="text-sm text-muted">{x.open} running</span>}</span><span className="text-sm text-muted">{starts(x.definition.trigger)}</span></Link></li>)}</ul> : <Empty title="No workflows yet">{manage ? "Take a ready-made one below, or make your own." : "A manager can make one."}</Empty>}
    {manage && STARTERS.some((s) => !all.some((x) => x.name === s.name)) && <section className="mt-8 max-w-3xl"><h2 className="text-xl font-semibold">Ready-made</h2><ul className="divide-y divide-line">{STARTERS.filter((s) => !all.some((x) => x.name === s.name)).map((s) => <li key={s.id} className="flex flex-wrap items-center gap-3 py-3"><span className="min-w-0 flex-1 basis-56"><b className="block font-medium">{s.name}</b><span className="text-sm text-muted">{s.about}</span></span><StarterButton name={s.name} definition={s.definition} /></li>)}</ul></section>}
    {runs.length > 0 && <section className="mt-8"><h2 className="text-xl font-semibold">Latest runs</h2><Runs runs={runs} /></section>}</>;
}
