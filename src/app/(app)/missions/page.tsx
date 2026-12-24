import Link from "next/link";
import { ArrowRight, BarChart3, BookOpen, CalendarDays, Coins, Cpu, FileText, Film, Flag, FlaskConical, Link2, Lock, Megaphone, PenSquare, Play, Repeat, Rocket, Share2, Sparkles, Target, Trophy, Users, Award, Check } from "lucide-react";
import { requireWs } from "@/lib/page";
import { getMission, listMissions } from "@/agents/missions";
import { AGENTS, type AgentKey } from "@/agents/registry";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { Markdown } from "../_arena/markdown";
import { MissionControls, NewMission } from "./forms";
import { growthTasks, STAGE_LABEL, type Stage, type Task } from "@/domain/growth-tasks";

export const metadata = { title: "Missions" };

const TONE: Record<string, "ok" | "warn" | "bad" | "info" | "muted" | "ember"> = { planning: "info", active: "ember", paused: "warn", completed: "ok", failed: "bad", cancelled: "muted" };
const TASK_TONE: Record<string, "ok" | "warn" | "bad" | "info" | "muted"> = { pending: "muted", running: "info", done: "ok", failed: "bad", skipped: "warn" };

const ICONS: Record<string, typeof Flag> = { book: BookOpen, link: Link2, rocket: Rocket, page: FileText, calendar: CalendarDays, play: Play, share: Share2, users: Users, film: Film, flag: Flag, pen: PenSquare, flask: FlaskConical, chart: BarChart3, target: Target, megaphone: Megaphone, coins: Coins, cpu: Cpu, repeat: Repeat };
const STAGE_ICON: Record<Stage, typeof Flag> = { prelaunch: Rocket, launch: Megaphone, growth: BarChart3, scale: Sparkles };

function TaskCard({ t }: { t: Task }) {
  const Icon = ICONS[t.icon] ?? Flag;
  return (
    <li className={`card flex items-center gap-3 p-3 sm:gap-4 sm:p-4 ${t.done ? "opacity-80" : ""}`}>
      <span className={`grid size-12 shrink-0 place-items-center rounded-[14px] border ${t.done ? "border-ok/50 bg-ok/10 text-ok" : "border-ember/50 bg-ember/10 text-ember"} sm:size-14`}>{t.done ? <Check size={26} /> : <Icon size={26} />}</span>
      <div className="min-w-0 flex-1">
        <p className="font-bold leading-tight sm:text-[17px]">{t.title}</p>
        <p className="mt-0.5 text-sm text-muted">{t.detail}{t.progress ? ` (${t.progress.have}/${t.progress.need})` : ""}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <span className="chip !min-h-7 border-ember/50 text-xs font-semibold"><Trophy size={13} className="text-ember" aria-hidden />{t.done ? "" : "+"}{t.xp} XP</span>
        {t.done ? <span className="text-xs font-semibold text-ok">Done</span>
          : <Link href={t.href} className="inline-flex min-h-9 items-center gap-1.5 rounded-[10px] bg-gradient-to-b from-[#f26419] to-[#c2410c] px-3 text-sm font-semibold text-white shadow-[0_8px_20px_-10px_rgba(255,106,39,.9)]">Do it<ArrowRight size={15} aria-hidden /><span className="sr-only">: {t.title}</span></Link>}
      </div>
    </li>
  );
}

export default async function MissionsPage({ searchParams }: { searchParams: Promise<{ m?: string; new?: string; tab?: string; stage?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const missions = await listMissions(ws.id);
  const selected = sp.m && missions.some((m) => m.id === sp.m) ? await getMission(ws.id, sp.m) : null;
  const g = await growthTasks(ws.id);
  const tab = ["active", "completed", "badges"].includes(sp.tab ?? "") ? sp.tab! : "all";
  const stage = (Object.keys(STAGE_LABEL) as Stage[]).includes(sp.stage as Stage) ? (sp.stage as Stage) : null;
  const aiActive = missions.filter((m) => ["planning", "active", "paused"].includes(m.status));
  const aiDone = missions.filter((m) => m.status === "completed");
  const shownMissions = tab === "active" ? aiActive : tab === "completed" ? aiDone : missions;
  const listTasks = g.tasks.filter((t) => (stage ? t.stage === stage : true) && (tab === "active" ? !t.done : tab === "completed" ? t.done : true));
  const pct = Math.round((g.completed / g.tasks.length) * 100);
  const tabHref = (t: string) => `/missions${t === "all" ? "" : `?tab=${t}`}`;
  const aiSection = (
    <>
      <PageHeader title="AI missions" subtitle="Persistent objectives that Torch's agents work on from the server, even while your phone and laptop are off. Every mission has task and token limits; drafts and sensitive actions wait for your approval." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card><CardTitle icon={<Flag size={20} />} title="New mission" /><NewMission /></Card>
          <Card>
            <CardTitle title={tab === "active" ? "Active AI missions" : tab === "completed" ? "Completed AI missions" : "All AI missions"} />
            {shownMissions.length ? <ul className="space-y-1.5">{shownMissions.map((m) => (
              <li key={m.id}><Link href={`/missions?m=${m.id}`} aria-current={m.id === sp.m ? "page" : undefined} className={`block rounded-[10px] border p-2.5 hover:border-ember/50 ${m.id === sp.m ? "border-ember/60 bg-elevated" : "border-line"}`}>
                <span className="flex items-center gap-2"><Badge tone={TONE[m.status]}>{m.status}</Badge>{m.every_hours ? <Badge tone="info">every {m.every_hours}h</Badge> : null}<span className="ml-auto text-xs text-muted">run {m.run_no}</span></span>
                <span className="mt-1 block truncate text-sm font-semibold">{m.title}</span>
                <span className="mt-1 block text-xs text-muted">{m.tasks_done}/{m.tasks_total} tasks · {Number(m.tokens).toLocaleString("en-GB")} tokens</span>
                {m.tasks_total > 0 && <span className="mt-1.5 block h-1.5 rounded-full bg-elevated"><span className="block h-1.5 rounded-full bg-ember" style={{ width: `${Math.round((m.tasks_done / m.tasks_total) * 100)}%` }} /></span>}
              </Link></li>
            ))}</ul> : <Empty title="No missions yet">Start one here or in the Arena's Mission mode.</Empty>}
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
  return (
    <>
      <section className="relative mb-4 overflow-hidden rounded-[20px] p-1">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-2.5 text-3xl font-extrabold tracking-tight sm:text-[38px]"><Target className="size-8 text-ember sm:size-10" aria-hidden /> Missions</h1>
            <p className="mt-1 max-w-xl text-[15px] text-fg/85">Action tasks to drive your launch, grow your audience and get real results, plus AI missions your agents run on the server.</p>
          </div>
          <Target aria-hidden className="hidden size-28 shrink-0 text-ember-2 drop-shadow-[0_0_30px_rgba(255,106,39,.9)] sm:block" strokeWidth={1.25} />
        </div>
      </section>
      <nav aria-label="Mission filters" className="mb-4 grid grid-cols-2 gap-1 rounded-[16px] border border-ember/40 bg-white/[.02] p-1 sm:grid-cols-4">
        {[["all", "All missions"], ["active", `Active (${g.tasks.length - g.completed + aiActive.length})`], ["completed", `Completed (${g.completed + aiDone.length})`], ["badges", "Badges"]].map(([k, l]) => (
          <Link key={k} href={tabHref(k!)} aria-current={tab === k ? "page" : undefined} className={`flex min-h-11 items-center justify-center gap-1.5 rounded-[12px] text-sm font-semibold ${tab === k ? "bg-gradient-to-b from-[#f26419] to-[#c2410c] text-white shadow-[0_8px_20px_-10px_rgba(255,106,39,.9)]" : "text-fg/85 hover:bg-white/[.04]"}`}>
            {k === "badges" && <Award size={16} className={tab === k ? "" : "text-ember"} aria-hidden />}{l}</Link>
        ))}
      </nav>
      {(selected || sp.new) && aiSection}
      {tab !== "badges" && <>
        <section className="stat-tile mb-5 p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <Trophy size={30} className="shrink-0 text-ember-2" aria-hidden />
            <div className="min-w-0 flex-1"><p className="text-lg font-bold">Mission progress</p><p className="text-sm text-fg/80">{g.completed} of {g.tasks.length} growth tasks completed · {g.xp.toLocaleString("en")} of {g.xpTotal.toLocaleString("en")} XP</p></div>
            <p className="text-3xl font-extrabold tabular-nums">{pct}%</p>
          </div>
          <div className="progress mt-3 !h-3" role="progressbar" aria-valuemin={0} aria-valuemax={g.tasks.length} aria-valuenow={g.completed} aria-label="Growth tasks completed"><span style={{ width: `${pct}%` }} /></div>
        </section>
        {tab === "all" && !stage && g.today.length > 0 && <>
          <h2 className="mb-3 flex items-center gap-2 text-xl font-bold"><Target size={22} className="text-ember" aria-hidden /> Next up ({g.today.length})</h2>
          <ul className="mb-6 space-y-3">{g.today.map((t) => <TaskCard key={t.id} t={t} />)}</ul>
        </>}
        <h2 className="mb-3 flex items-center gap-2 text-xl font-bold"><Flag size={22} className="text-ember" aria-hidden /> Launch milestone missions</h2>
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{g.stages.map((st) => {
          const Icon = STAGE_ICON[st.id]; const on = stage === st.id;
          return <Link key={st.id} href={on ? tabHref(tab) : `/missions?${tab !== "all" ? `tab=${tab}&` : ""}stage=${st.id}`} aria-current={on ? "true" : undefined}
            className={`tile flex flex-col items-center gap-1 p-3 text-center ${on ? "!border-ember shadow-[0_0_22px_-6px_rgba(255,106,39,.8)]" : ""}`}>
            <Icon size={26} className="text-ember" aria-hidden /><b className="text-[15px]">{st.label}</b><span className="text-sm text-fg/80">({st.done}/{st.total})</span>
            <span className="progress mt-1 w-full !h-1.5"><span style={{ width: `${(st.done / st.total) * 100}%` }} /></span></Link>;
        })}</div>
        {(stage || tab !== "all") && <ul className="mb-6 space-y-3">{listTasks.length ? listTasks.map((t) => <TaskCard key={t.id} t={t} />) : <Card><Empty title="Nothing here">No growth tasks match this filter.</Empty></Card>}</ul>}
      </>}
      <section className="panel-hot mb-5 flex items-center gap-4 p-4 sm:p-5">
        <Award size={44} className="shrink-0 text-ember-2 drop-shadow-[0_0_18px_rgba(255,106,39,.9)]" aria-hidden />
        <div className="min-w-0"><p className="text-lg font-bold">Complete missions, earn XP and badges</p><p className="text-sm text-fg/85">Torch checks every task against your real records. XP and badges show your progress; they are not money, credits or perks.</p></div>
      </section>
      <h2 className="mb-3 flex items-center gap-2 text-xl font-bold"><Award size={22} className="text-ember" aria-hidden /> Your badges</h2>
      <ul className="mb-8 grid grid-cols-3 gap-3 sm:grid-cols-5">{g.badges.map((b) => (
        <li key={b.id} className="flex flex-col items-center gap-1.5 text-center" title={b.detail}>
          <span className={`grid size-16 place-items-center rounded-[18px] border-2 sm:size-20 ${b.earned ? "border-ember bg-gradient-to-b from-ember/40 to-ember/10 text-white shadow-[0_0_22px_-4px_rgba(255,106,39,.9)]" : "border-white/15 bg-white/[.03] text-muted"}`}>
            {b.earned ? <Award size={34} aria-hidden /> : <Lock size={28} aria-hidden />}</span>
          <b className={`text-sm ${b.earned ? "" : "text-muted"}`}>{b.name}</b><span className="text-[11px] text-muted">{b.earned ? "Earned" : b.detail}</span>
        </li>))}</ul>
      {!selected && !sp.new && tab !== "badges" && aiSection}
    </>
  );
}
