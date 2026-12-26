import Link from "next/link";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { departmentReports, getDepartment, listDepartments, TEMPLATES, type DepartmentView } from "@/agents/departments";
import { SPECIALISTS } from "@/agents/missions";
import { AGENTS } from "@/agents/registry";
import { agentKey, listCustom } from "@/agents/custom";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { Markdown } from "../_arena/markdown";
import { Refresh } from "../workflows/controls";
import { DepartmentForm, DepartmentControls, GiveTask, Starters } from "./forms";

export const metadata = { title: "Departments" };
const n = (x: number) => x.toLocaleString("en-GB");
const every = (h: number) => (h === 24 ? "every day" : h === 168 ? "every week" : h % 24 === 0 ? `every ${h / 24} days` : `every ${h} hours`);

function State({ d, tz }: { d: DepartmentView; tz: string }) {
  const m = d.work.find((w) => w.every_hours);
  if (d.status === "paused") return <p className="text-sm text-muted">Paused by you.</p>;
  if (!m) return <p className="text-sm text-muted">No work is planned.</p>;
  if (m.status === "paused") return <p className="text-sm text-warn">{m.last_error ?? "Paused"} {m.resume_at ? `It goes on by itself on ${fmtDate(m.resume_at, tz)}.` : ""}</p>;
  if (m.status === "failed") return <p className="text-sm text-bad">The last run did not work{m.last_error ? `: ${m.last_error}` : "."}</p>;
  return <p className="text-sm text-muted">{m.next_run_at ? `Next work on ${fmtDate(m.next_run_at, tz)}.` : "Working now."}</p>;
}
function Budget({ d }: { d: DepartmentView }) {
  if (d.monthlyTokens === null) return <p className="text-sm text-muted">{n(d.usedTokens)} tokens this month. No limit of its own.</p>;
  const pct = Math.min(100, Math.round((100 * d.usedTokens) / Math.max(1, d.monthlyTokens)));
  return <div className="text-sm"><p className="flex justify-between gap-2"><span>AI use this month</span><span className="tabular-nums">{pct}% of its limit</span></p>
    <div className="progress mt-1" role="progressbar" aria-label="AI use this month" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
    {d.monthlyCostUsd !== null && <p className="mt-1 text-muted">${d.usedCost.toFixed(2)} of ${d.monthlyCostUsd.toFixed(2)}</p>}</div>;
}
const Needs = ({ blockers }: { blockers: string[] }) => blockers.length ? <div className="text-sm"><p className="font-semibold text-warn">It needs you</p><ul className="list-disc pl-5">{blockers.map((b) => <li key={b}>{b}</li>)}</ul></div> : null;

export default async function Departments({ searchParams }: { searchParams: Promise<{ d?: string; new?: string }> }) {
  const { ws } = await requireWs(), sp = await searchParams, manage = atLeast(ws.role, "manager");
  const people = [...SPECIALISTS.map((k) => ({ key: k as string, name: AGENTS[k].name, role: AGENTS[k].role })), ...(await listCustom(ws.id)).filter((a) => a.status === "active" && a.config.collaboration.team).map((a) => ({ key: agentKey(a.id), name: a.name, role: a.config.role }))];
  const back = <Link href="/departments" className="text-sm font-medium text-ember">All departments</Link>;
  if (sp.d && /^[0-9a-f-]{36}$/.test(sp.d)) {
    const d = await getDepartment(ws.id, sp.d).catch(() => null); if (!d) return <><PageHeader title="Departments" action={back} /><Empty title="This department is gone">It was closed, or it belongs to another brand.</Empty></>;
    const reports = await departmentReports(ws.id, d.id), single = d.work.filter((w) => !w.every_hours), busy = d.work.some((w) => ["planning", "active"].includes(w.status) && !w.next_run_at);
    return <><PageHeader title={`${d.icon} ${d.name}`} subtitle={d.goal} action={back} />{busy && <Refresh every={5000} />}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]"><div className="min-w-0 space-y-6">
        <section className="space-y-3"><State d={d} tz={ws.timezone} />{manage && <DepartmentControls id={d.id} name={d.name} status={d.status} canRun={d.work.some((w) => w.every_hours && (w.status === "failed" || (w.status === "active" && w.next_run_at)))} />}</section>
        {manage && d.status === "active" && <GiveTask id={d.id} />}
        {single.length > 0 && <section><h2 className="mb-2 text-lg font-bold">Single tasks</h2><ul className="divide-y divide-line text-sm">{single.map((w) => <li key={w.id} className="flex items-center gap-2 py-2"><Link className="min-w-0 flex-1 truncate" href={`/missions?m=${w.id}`}>{w.title}</Link><Badge tone={w.status === "failed" ? "bad" : w.status === "paused" ? "warn" : "info"}>{w.status === "paused" ? "Waiting" : w.status === "failed" ? "Failed" : "Working"}</Badge></li>)}</ul></section>}
        <section><h2 className="mb-2 text-lg font-bold">Reports</h2>{reports.length ? <ul className="divide-y divide-line">{reports.map((r, i) => <li key={`${r.mission_id}${r.run_no}`} className="space-y-2 py-3"><p className="text-sm text-muted">{fmtDate(r.created_at, ws.timezone)}{r.title !== d.name ? `, ${r.title}` : ""}. {r.tasks_done} of {r.tasks_total} tasks done.</p><Needs blockers={r.blockers} />
          <details open={i === 0}><summary className="cursor-pointer py-1 font-medium">What was done</summary><Markdown text={r.outcome} /><p className="mt-2 text-sm"><Link className="text-ember" href={`/missions?m=${r.mission_id}`}>Every task and its evidence</Link></p></details></li>)}</ul> : <p className="text-sm text-muted">The first report comes after the first run.</p>}</section>
      </div><aside className="min-w-0 space-y-6"><Budget d={d} />
        <section><h2 className="mb-1 font-bold">Who works here</h2><p className="mb-2 text-sm text-muted">Works {every(d.every_hours)}.</p>{d.people.length ? <ul className="text-sm">{d.people.map((p) => <li key={p.key} className="py-1">{p.name}{p.gone && <span className="text-warn"> (not active, so it gets no tasks)</span>}</li>)}</ul> : <p className="text-sm">Torch chooses the right agents for each run.</p>}</section>
        {manage && <details><summary className="cursor-pointer py-2 font-semibold">Change this department</summary><DepartmentForm key={JSON.stringify(d.people)} people={people} was={{ id: d.id, name: d.name, icon: d.icon, goal: d.goal, measures: d.measures, members: d.members, notes: d.notes, everyHours: d.every_hours, monthlyTokens: d.monthlyTokens ?? 1_500_000, monthlyCostUsd: d.monthlyCostUsd }} /></details>}
      </aside></div></>;
  }
  const list = await listDepartments(ws.id), free = TEMPLATES.filter((t) => !list.some((d) => d.name.toLowerCase() === t.name.toLowerCase()));
  return <><PageHeader title="Departments" subtitle="Agents that work together on one goal, with one budget. You get a report after each run." />
    {list.length > 0 && <ul className="mb-8 grid gap-4 lg:grid-cols-2">{list.map((d) => <li key={d.id} className="card space-y-3 p-4"><Link href={`/departments?d=${d.id}`} className="block text-lg font-bold">{d.icon} {d.name}</Link><State d={d} tz={ws.timezone} />{d.report && <Needs blockers={d.report.blockers} />}<Budget d={d} /></li>)}</ul>}
    {manage ? <div className="grid gap-6 xl:grid-cols-2">{free.length > 0 && <section><h2 className="mb-1 text-lg font-bold">Start one that is ready</h2><p className="mb-2 text-sm text-muted">It begins at once and uses your AI model. Your approval rules stay as they are.</p><Starters list={free.map((t) => ({ ...t, people: t.members.map((m) => AGENTS[m].name) }))} /></section>}
      <Card><CardTitle title="Make your own" subtitle="A name and a goal are enough." /><DepartmentForm people={people} /></Card></div> : !list.length && <Empty title="No departments yet">A manager can start one.</Empty>}</>;
}
