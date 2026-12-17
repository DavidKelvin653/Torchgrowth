import Link from "next/link";
import { Flag } from "lucide-react";
import { requireWs } from "@/lib/page";
import { getMission, listMissions } from "@/agents/missions";
import { AGENTS, type AgentKey } from "@/agents/registry";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { Markdown } from "../_arena/markdown";
import { MissionControls, NewMission } from "./forms";

export const metadata = { title: "Missions" };

const TONE: Record<string, "ok" | "warn" | "bad" | "info" | "muted" | "ember"> = { planning: "info", active: "ember", paused: "warn", completed: "ok", failed: "bad", cancelled: "muted" };
const TASK_TONE: Record<string, "ok" | "warn" | "bad" | "info" | "muted"> = { pending: "muted", running: "info", done: "ok", failed: "bad", skipped: "warn" };

export default async function MissionsPage({ searchParams }: { searchParams: Promise<{ m?: string; new?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const missions = await listMissions(ws.id);
  const selected = sp.m && missions.some((m) => m.id === sp.m) ? await getMission(ws.id, sp.m) : null;
  return (
    <>
      <PageHeader title="Missions" subtitle="Persistent objectives that Torch's agents work on from the server, even while your phone and laptop are off. Every mission has task and token limits; drafts and sensitive actions wait for your approval." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card><CardTitle icon={<Flag size={20} />} title="New mission" /><NewMission /></Card>
          <Card>
            <CardTitle title="All missions" />
            {missions.length ? <ul className="space-y-1.5">{missions.map((m) => (
              <li key={m.id}><Link href={`/missions?m=${m.id}`} aria-current={m.id === sp.m ? "page" : undefined} className={`block rounded-[10px] border p-2.5 hover:border-ember/50 ${m.id === sp.m ? "border-ember/60 bg-elevated" : "border-line"}`}>
                <span className="flex items-center gap-2"><Badge tone={TONE[m.status]}>{m.status}</Badge>{m.every_hours ? <Badge tone="info">every {m.every_hours}h</Badge> : null}<span className="ml-auto text-xs text-muted">run {m.run_no}</span></span>
                <span className="mt-1 block truncate text-sm font-semibold">{m.title}</span>
                <span className="mt-1 block text-xs text-muted">{m.tasks_done}/{m.tasks_total} tasks · {Number(m.tokens).toLocaleString("en-GB")} tokens</span>
                {m.tasks_total > 0 && <span className="mt-1.5 block h-1.5 rounded-full bg-elevated"><span className="block h-1.5 rounded-full bg-ember" style={{ width: `${Math.round((m.tasks_done / m.tasks_total) * 100)}%` }} /></span>}
              </Link></li>
            ))}</ul> : <Empty title="No missions yet">Start one here or in Torch Arena's Mission mode.</Empty>}
          </Card>
        </div>
        {selected ? (
          <div className="min-w-0 space-y-4">
            <Card>
              <CardTitle title={selected.mission.title} action={<Badge tone={TONE[selected.mission.status]}>{selected.mission.status}</Badge>} />
              <p className="text-sm">{selected.mission.objective}</p>
              {selected.mission.success_metrics.length > 0 && <p className="mt-2 text-sm text-muted">Success metrics: {selected.mission.success_metrics.join(" · ")}</p>}
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-muted">Run</dt><dd className="font-semibold">{selected.mission.run_no}{selected.mission.every_hours ? ` (every ${selected.mission.every_hours}h)` : ""}</dd></div>
                <div><dt className="text-xs text-muted">Tokens this run</dt><dd className="font-semibold">{selected.tokensThisRun === null ? "–" : `${selected.tokensThisRun.toLocaleString("en-GB")} / ${selected.mission.max_tokens_per_run.toLocaleString("en-GB")}`}</dd></div>
                <div><dt className="text-xs text-muted">All runs</dt><dd className="font-semibold">{selected.usage.tokens.toLocaleString("en-GB")} tokens{selected.usage.costUsd ? ` · ~$${selected.usage.costUsd.toFixed(4)}` : ""}</dd></div>
                <div><dt className="text-xs text-muted">{selected.mission.next_run_at ? "Next run" : "Ends"}</dt><dd className="font-semibold">{selected.mission.next_run_at ? fmtDate(selected.mission.next_run_at, ws.timezone) : selected.mission.ends_at ? fmtDate(selected.mission.ends_at, ws.timezone) : "–"}</dd></div>
              </dl>
              {selected.mission.last_error && <p role="alert" className="mt-3 rounded-[10px] border border-warn/40 bg-warn/10 p-2.5 text-sm">{selected.mission.last_error}</p>}
              <MissionControls id={selected.mission.id} status={selected.mission.status} waiting={Boolean(selected.mission.next_run_at)} />
              {selected.mission.conversation_id && <p className="mt-2 text-xs"><Link href={`/?c=${selected.mission.conversation_id}`} className="text-ember underline">Open the conversation</Link></p>}
            </Card>
            <Card>
              <CardTitle title="Tasks" subtitle="Independent tasks run in parallel; a task starts when the tasks it depends on are done." />
              {selected.tasks.length ? [...new Set(selected.tasks.map((t) => t.run_no))].map((run) => (
                <div key={run} className="mb-3">
                  <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">Run {run}</p>
                  <ol className="space-y-2">{selected.tasks.filter((t) => t.run_no === run).map((t) => (
                    <li key={t.id} className="rounded-[12px] border border-line p-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">#{t.seq}</span><b>{t.title}</b><Badge tone={TASK_TONE[t.status]}>{t.status}</Badge>
                        <span className="text-xs text-muted">{AGENTS[t.agent as AgentKey]?.name}{t.depends_on.length ? ` · after #${t.depends_on.join(", #")}` : ""}{t.attempts > 1 ? ` · attempt ${t.attempts}` : ""}{t.tokens ? ` · ${t.tokens.toLocaleString("en-GB")} tokens` : ""}</span></div>
                      {t.error && t.status !== "done" && <p className="mt-1 text-xs text-warn">{t.error}</p>}
                      {t.result && <details className="mt-1.5"><summary className="cursor-pointer text-xs text-ember">Result</summary><div className="mt-1.5 text-sm"><Markdown text={t.result} /></div></details>}
                    </li>
                  ))}</ol>
                </div>
              )) : <p className="text-sm text-muted">{selected.mission.status === "planning" ? "Commander is planning on the server (the worker must be running)." : "No tasks."}</p>}
            </Card>
            {selected.mission.outcome && <Card><CardTitle title="Latest outcome" /><Markdown text={selected.mission.outcome} /></Card>}
            <Card>
              <CardTitle title="History" />
              <ul className="space-y-1.5 text-sm">{selected.events.map((e) => <li key={e.id} className="flex gap-2"><span className="shrink-0 text-xs text-muted">{fmtDate(e.created_at, ws.timezone)}</span><span className="min-w-0 break-words">{e.message}</span></li>)}</ul>
            </Card>
          </div>
        ) : <Card className="hidden h-fit xl:block"><Empty title="Select a mission">Missions show their plan, task results, token use and full history here.</Empty></Card>}
      </div>
    </>
  );
}
