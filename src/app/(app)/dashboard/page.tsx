import Link from "next/link";
import { Activity, AlertTriangle, BarChart3, CalendarClock, CalendarDays, CheckCircle2, ChevronRight, CircleSlash, Download, ExternalLink, FileText, FlaskConical, Link2, MousePointerClick, PenSquare, Plus, Rocket, Send, Settings2, Clapperboard, Users, Megaphone as MegaphoneIcon } from "lucide-react";
import { formatUptime, requireWs, workerStatus } from "@/lib/page";
import { failedJobs } from "@/domain/ops";
import { Megaphone } from "lucide-react";
import { operationalStats } from "@/lib/queries";
import { q } from "@/lib/db";
import { Badge, Button, Card, CardTitle, Empty, fmtDate } from "@/components/ui";
import { MarkRead, StopSwitch } from "./dashboard-actions";
import { DashCountdown } from "./countdown";
import { LineChart } from "@/components/line-chart";
import { launchReport, listMilestones } from "@/domain/launches";
import { q1 } from "@/lib/db";

export const metadata = { title: "Dashboard" };

function Stat({ label, value, icon, href, tone }: { label: string; value: number | string; icon: React.ReactNode; href?: string; tone?: string }) {
  const body = (
    <div className="card flex h-full items-center gap-3 p-4 transition-colors hover:border-ember/40">
      <div className={`icon-tile size-12 shrink-0 ${tone ?? "text-ember"}`}>{icon}</div>
      <div className="min-w-0">
        <p className="tile-figure font-extrabold leading-none">{value}</p>
        <p className="mt-1 text-sm text-muted">{label}</p>
      </div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const SEV: Record<string, "ok" | "warn" | "bad" | "info"> = { success: "ok", warning: "warn", danger: "bad", info: "info" };

function Tile({ label, value, icon, href }: { label: string; value: number | string; icon: React.ReactNode; href?: string }) {
  const body = (
    <div className="stat-tile flex h-full items-center gap-3 p-3 sm:gap-4 sm:p-4">
      <div className="stat-icon size-11 shrink-0 sm:size-14">{icon}</div>
      <div className="min-w-0"><p className="text-sm leading-tight text-fg/90 sm:text-[15px]">{label}</p><p className="tile-figure font-extrabold tabular-nums sm:text-3xl">{value}</p></div>
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}

function QuickAction({ href, icon, label, hot, external }: { href: string; icon: React.ReactNode; label: string; hot?: boolean; external?: boolean }) {
  return <Link href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})} className={`tile flex min-h-[84px] flex-col items-center justify-center gap-1.5 p-2 text-center text-[13px] font-medium leading-tight ${hot ? "tile-hot" : ""}`}>
    <span className={hot ? "text-white" : "text-ember"}>{icon}</span>{label}</Link>;
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { ws, user } = await requireWs();
  const range = (await searchParams).range === "30" ? 30 : 7;
  const [s, worker, notes, stop] = await Promise.all([
    operationalStats(ws.id, 30),
    workerStatus(),
    q<{ id: string; severity: string; message: string; created_at: Date; read_at: Date | null; entity_type: string | null; entity_id: string | null }>(
      `SELECT id, severity, message, created_at, read_at, entity_type, entity_id FROM notifications WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 12`, [ws.id]),
    q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`),
  ]);
  const jobErrors = await failedJobs(5);
  // Real campaign progress: slots due in the last 7 days vs. slots actually accepted by the provider.
  const camps = await q<{ id: string; name: string; status: string; local_time: string; timezone: string; due: number; done: number; next_at: Date | null }>(
    `SELECT c.id, c.name, c.status, c.local_time, c.timezone,
       (SELECT count(*)::int FROM occurrences o WHERE o.campaign_id=c.id AND o.scheduled_at <= now() AND o.scheduled_at > now() - interval '7 days') AS due,
       (SELECT count(*)::int FROM occurrences o WHERE o.campaign_id=c.id AND o.state='DONE' AND o.scheduled_at > now() - interval '7 days') AS done,
       (SELECT min(o.scheduled_at) FROM occurrences o WHERE o.campaign_id=c.id AND o.scheduled_at > now() AND o.state NOT IN ('CANCELLED','MISSED','SKIPPED')) AS next_at
       FROM campaigns c WHERE c.workspace_id=$1 AND c.status IN ('ACTIVE','PAUSED','NEEDS_REAUTHORIZATION') ORDER BY c.status, c.created_at DESC LIMIT 4`, [ws.id]);
  const max = Math.max(1, ...s.daily.map((d) => d.n));
  const focus = await q1<{ id: string; name: string; summary: string; launch_at: Date; published: boolean; status: string; slug: string; cover: string | null }>(
    `SELECT l.id, l.name, l.summary, l.launch_at, l.published, l.status, l.slug, p.cover_asset_id cover FROM launches l JOIN products p ON p.id=l.product_id
      WHERE l.workspace_id=$1 AND l.status <> 'archived' ORDER BY (l.launch_at < now()), abs(extract(epoch FROM l.launch_at - now())) LIMIT 1`, [ws.id]);
  const lr = focus ? await launchReport(ws.id, focus.id, ws.timezone) : null;
  const ms = focus ? await listMilestones(ws.id, focus.id) : [];
  const publishedPosts = new Set(ms.length ? (await q<{ id: string }>(`SELECT id FROM posts WHERE workspace_id=$1 AND id = ANY($2::uuid[]) AND status IN ('PROVIDER_ACCEPTED','VERIFIED')`, [ws.id, ms.flatMap((m) => m.post_ids)])).map((r) => r.id) : []);
  const msDone = ms.filter((m) => m.post_ids.some((p) => publishedPosts.has(p)));
  const days = Array.from({ length: range }, (_, i) => new Date(Date.now() - (range - 1 - i) * 864e5));
  const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ws.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const daily = focus ? await q<{ day: string; clicks: number; signups: number }>(
    `WITH c AS (SELECT to_char(lc.clicked_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day, count(*)::int n FROM link_clicks lc JOIN launch_milestones m ON m.link_id=lc.link_id
                 WHERE m.launch_id=$1 AND lc.device <> 'bot' AND lc.clicked_at > now() - make_interval(days => $2) GROUP BY 1),
          s AS (SELECT to_char(created_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day, count(*)::int n FROM launch_signups WHERE launch_id=$1 AND created_at > now() - make_interval(days => $2) GROUP BY 1)
     SELECT COALESCE(c.day, s.day) AS day, COALESCE(c.n,0) clicks, COALESCE(s.n,0) signups FROM c FULL JOIN s ON s.day=c.day`, [focus.id, range, ws.timezone]) : [];
  const fmtDay = new Intl.DateTimeFormat("en-GB", { timeZone: ws.timezone, day: "numeric", month: "short" });
  const firstName = user.email.split("@")[0]!.split(/[._-]/)[0]!.replace(/^\w/, (c) => c.toUpperCase());
  const live = focus ? focus.status === "launched" || focus.launch_at.getTime() <= Date.now() : false;
  const botState = stop?.value.stopped ? { tone: "bad" as const, label: "Stopped (emergency stop on)" } : worker.state !== "online" ? { tone: "bad" as const, label: worker.state === "never" ? "Worker never started" : "Worker offline" } : s.activeCampaigns ? { tone: "ok" as const, label: "Active" } : { tone: "warn" as const, label: "Idle: no active campaign" };
  return (
    <>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="tile-figure font-extrabold tracking-tight sm:text-[30px]">Welcome back, {firstName} <span aria-hidden>👋</span></h1>
          <p className="mt-1 text-sm text-muted sm:text-[15px]">Here&apos;s what&apos;s happening with {ws.name} today. Every figure comes from this app&apos;s own records.</p>
        </div>
        <Button asChild variant="primary" size="lg"><Link href="/launches"><Plus size={20} /> New launch</Link></Button>
      </div>

      {focus && lr ? (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Tile label="Sign-ups" value={lr.signups} icon={<Users size={26} />} href={`/launches?l=${focus.id}`} />
            <Tile label="Beta testers" value={lr.betaTesters} icon={<FlaskConical size={26} />} href={`/launches?l=${focus.id}`} />
            <Tile label="Referrals" value={lr.referredSignups} icon={<Link2 size={26} />} href={`/launches?l=${focus.id}`} />
            <Tile label="Landing clicks" value={lr.landingClicks} icon={<MousePointerClick size={26} />} href="/attribution" />
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-[1.25fr_1fr]">
            <section className="card flex min-w-0 flex-col gap-4 p-4 sm:flex-row sm:p-5">
              <div className="grid size-28 shrink-0 place-items-center overflow-hidden rounded-[14px] border border-ember/40 bg-gradient-to-br from-ember/25 to-transparent sm:size-32">
                {focus.cover ? <img src={`/api/assets/${focus.cover}/file`} alt="" className="size-full object-cover" /> : <Rocket size={44} className="text-ember" aria-hidden />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><h2 className="min-w-0 break-words text-xl font-bold">{focus.name}</h2><Badge tone={focus.published ? "ok" : "muted"}>{focus.published ? "● Page live" : "Page offline"}</Badge></div>
                {focus.summary && <p className="mt-1 line-clamp-2 text-sm text-muted">{focus.summary}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="chip"><CalendarDays size={15} className="text-ember" aria-hidden /> {live ? "Launched" : "Launch"}: {fmtDate(focus.launch_at, ws.timezone, false)}</span>
                  <span className="chip"><Users size={15} className="text-ember" aria-hidden /> {lr.signups} sign-up{lr.signups === 1 ? "" : "s"}</span>
                </div>
                {focus.published
                  ? <Button asChild className="mt-3 w-full border-ember/70 text-ember sm:w-auto"><a href={lr.launch.url} target="_blank" rel="noreferrer"><ExternalLink size={17} /> View landing page</a></Button>
                  : <Button asChild className="mt-3 w-full sm:w-auto"><Link href={`/launches?l=${focus.id}`}>Publish the waiting-list page</Link></Button>}
              </div>
            </section>
            <section className="panel-hot p-4 sm:p-5">
              <div className="relative z-10 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="title-bar mb-3 text-lg font-bold">{live ? "Launched" : "Launch countdown"}</h2>
                  {live ? <p className="text-sm text-fg/85">{focus.name} launched on {fmtDate(focus.launch_at, ws.timezone, false)}. Track results in Campaign Intelligence.</p> : <DashCountdown at={focus.launch_at.toISOString()} />}
                </div>
                <Rocket aria-hidden className="hidden size-20 shrink-0 -rotate-12 text-ember-2 drop-shadow-[0_0_24px_rgba(255,106,39,.9)] sm:block" strokeWidth={1.5} />
              </div>
            </section>
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardTitle title="Launch progress" subtitle={ms.length ? `${msDone.length} of ${ms.length} milestones published` : "No schedule yet"} action={ms.length ? <span className="text-xl font-extrabold tabular-nums">{Math.round((msDone.length / ms.length) * 100)}%</span> : undefined} />
              {ms.length ? <>
                <div className="progress mb-3" role="progressbar" aria-valuemin={0} aria-valuemax={ms.length} aria-valuenow={msDone.length} aria-label="Launch milestones published"><span style={{ width: `${(msDone.length / ms.length) * 100}%` }} /></div>
                <ul className="divide-y divide-line">{ms.slice(0, 7).map((m) => {
                  const done = msDone.includes(m);
                  return <li key={m.id}><Link href={`/launches?l=${focus.id}`} className="flex min-h-12 items-center gap-3 py-1.5 hover:text-ember">
                    <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border-2 text-[11px] font-bold ${done ? "border-ok bg-ok text-black" : m.status === "drafted" ? "border-ember" : "border-white/25"}`}>{done ? "✓" : ""}</span>
                    <span className="min-w-0 flex-1 truncate text-[15px]">{m.title}<span className="sr-only">{done ? " (published)" : m.status === "drafted" ? " (drafted)" : m.status === "skipped" ? " (skipped)" : " (planned)"}</span></span>
                    <span className="chip shrink-0 !min-h-8 text-xs"><CalendarDays size={13} className="text-ember" aria-hidden />{fmtDate(m.due_at, ws.timezone, false)}</span>
                    <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
                  </Link></li>;
                })}</ul>
              </> : <Empty title="Build the launch schedule">Teaser, announcement, demos, countdown and launch day, from your approved facts. <Link className="text-ember underline" href={`/launches?l=${focus.id}`}>Open the launch</Link></Empty>}
            </Card>
            <div className="flex min-w-0 flex-col gap-4">
              <Card>
                <CardTitle title="Quick actions" />
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <QuickAction hot href={`/launches?l=${focus.id}`} icon={<Rocket size={24} />} label="Edit launch" />
                  {focus.published ? <QuickAction href={lr.launch.url} external icon={<ExternalLink size={24} />} label="Open page" /> : <QuickAction href={`/launches?l=${focus.id}`} icon={<ExternalLink size={24} />} label="Publish page" />}
                  <QuickAction href={`/api/launches/${focus.id}/signups`} icon={<Download size={24} />} label="Export sign-ups" />
                  <QuickAction href="/calendar" icon={<CalendarClock size={24} />} label="Schedule content" />
                  <QuickAction href="/campaigns/new" icon={<MegaphoneIcon size={24} />} label="Create campaign" />
                  <QuickAction href="/commercial" icon={<Clapperboard size={24} />} label="Make a video" />
                  <QuickAction href="/attribution" icon={<BarChart3 size={24} />} label="View analytics" />
                  <QuickAction href={`/launches?l=${focus.id}`} icon={<Settings2 size={24} />} label="Launch settings" />
                </div>
              </Card>
              <Card>
                <div className="mb-3 flex flex-wrap items-center gap-2"><h2 className="title-bar mr-auto text-[17px] font-bold">Landing page performance</h2>
                  <div className="flex gap-1.5">{[7, 30].map((r) => <Link key={r} href={`/dashboard?range=${r}`} aria-current={r === range ? "true" : undefined} className={`chip ${r === range ? "chip-on" : ""}`}>Last {r} days</Link>)}</div></div>
                {!daily.length && <p className="mb-2 text-sm text-muted">No landing clicks or sign-ups in this period yet.</p>}
                <LineChart title={`Landing clicks and sign-ups per day, last ${range} days`} labels={days.map((d) => fmtDay.format(d))}
                  series={[{ name: "Clicks", color: "#F26419", values: days.map((d) => daily.find((x) => x.day === dayKey(d))?.clicks ?? 0) },
                    { name: "Sign-ups", color: "#3D8FD6", values: days.map((d) => daily.find((x) => x.day === dayKey(d))?.signups ?? 0) }]} />
                <p className="mt-1 text-xs text-muted">Human clicks on this launch&apos;s milestone links (previews and bots excluded) and consented sign-ups.</p>
              </Card>
            </div>
          </div>
        </>
      ) : (
        <section className="panel-hot mb-4 flex flex-wrap items-center gap-4 p-5 sm:p-6">
          <Rocket aria-hidden className="size-14 shrink-0 text-ember-2 drop-shadow-[0_0_20px_rgba(255,106,39,.9)]" strokeWidth={1.5} />
          <div className="min-w-44 flex-1"><h2 className="text-xl font-bold">Plan your first launch</h2><p className="mt-1 text-sm text-fg/85">A waiting-list page with consent-based sign-ups, a dated launch schedule from your approved product facts, and a live countdown here.</p></div>
          <Button asChild variant="primary"><Link href="/launches"><Plus size={18} /> New launch</Link></Button>
        </section>
      )}

      <div className="mb-3 mt-8 flex flex-wrap items-center gap-2">
        <h2 className="title-bar mr-auto text-lg font-bold">Publishing</h2>
        <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line bg-bg/60 px-3 text-sm">
          <span aria-hidden className={`size-2.5 rounded-full ${worker.state === "online" ? "bg-ok shadow-[0_0_8px_#3ddc84]" : "bg-bad"}`} />
          <b className={worker.state === "online" ? "text-ok" : "text-bad"}>{worker.state === "online" ? "Worker running" : worker.state === "offline" ? "Worker offline" : "Worker not started"}</b>
          {worker.state === "online" && <span className="border-l border-line pl-2 text-muted">Uptime {formatUptime(worker.startedAt)}</span>}
        </span>
        <Button asChild><Link href="/studio"><PenSquare size={18} /> Create post</Link></Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Card className="ember-glow">
          <CardTitle icon={<span className="icon-tile size-10"><Activity size={20} /></span>} title="Bot status" subtitle="Publishing runs on the server worker, not in this browser." action={<Badge tone={botState.tone}>{botState.label}</Badge>} />
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-muted">Worker heartbeat</dt><dd className="font-semibold">{worker.lastSeenAt ? fmtDate(worker.lastSeenAt, ws.timezone) : "None yet"}</dd></div>
            <div><dt className="text-muted">Queue lag</dt><dd className="font-semibold">{worker.state === "online" ? `${worker.queueLagSec}s` : "—"}</dd></div>
            <div><dt className="text-muted">Active campaigns</dt><dd className="font-semibold">{s.activeCampaigns}</dd></div>
            <div className="col-span-2 sm:col-span-3"><dt className="text-muted">Next scheduled</dt>
              <dd className="font-semibold">{s.next ? <Link className="hover:text-ember" href={`/posts/${s.next.id}`}>{fmtDate(s.next.scheduled_at, ws.timezone)} · {s.next.caption.slice(0, 60)}…</Link> : s.nextPlanned ? `${fmtDate(s.nextPlanned.scheduled_at, ws.timezone)} · ${s.nextPlanned.name} (content prepared ~36h ahead)` : "Nothing scheduled"}</dd></div>
          </dl>
          <div className="mt-4 border-t border-line pt-4"><StopSwitch stopped={Boolean(stop?.value.stopped)} /></div>
        </Card>
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Drafts / approval" value={s.drafts} icon={<FileText size={20} />} href="/history?tab=drafts" />
          <Stat label="Scheduled" value={s.scheduled} icon={<CalendarClock size={20} />} href="/calendar" />
          <Stat label={`Accepted (${s.sinceDays}d)${s.published !== s.publishedReal ? ` · ${s.published - s.publishedReal} mock` : ""}`} value={s.published} icon={<CheckCircle2 size={20} />} href="/history" tone="text-ok" />
          <Stat label="Failed / held" value={s.failed + s.needsReconciliation} icon={<CircleSlash size={20} />} href="/history?tab=problems" tone="text-bad" />
        </div>
      </div>

      {jobErrors.length > 0 && (
        <Card className="mb-4 border-bad/50">
          <CardTitle icon={<AlertTriangle size={20} className="text-bad" />} title={`${jobErrors.length} background job(s) failed`} subtitle="These did not complete after their allowed attempts. Scheduled posts are not affected unless listed on the post." />
          <ul className="space-y-1 text-sm">{jobErrors.map((j) => <li key={j.id}><b>{j.task_identifier}</b> · {fmtDate(j.run_at, ws.timezone)} · <span className="text-muted">{j.last_error}</span></li>)}</ul>
        </Card>
      )}
      {(s.needsReconciliation > 0 || s.accountsNeedingAttention > 0 || s.awaitingApproval > 0) && (
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {s.needsReconciliation > 0 && <Link href="/history?tab=problems" className="card flex items-center gap-3 border-bad/50 p-4 text-sm"><AlertTriangle className="text-bad" /> {s.needsReconciliation} post(s) with unknown delivery. Check LinkedIn.</Link>}
          {s.accountsNeedingAttention > 0 && <Link href="/connections" className="card flex items-center gap-3 border-warn/50 p-4 text-sm"><Link2 className="text-warn" /> {s.accountsNeedingAttention} account(s) need attention</Link>}
          {s.awaitingApproval > 0 && <Link href="/history?tab=drafts" className="card flex items-center gap-3 border-info/50 p-4 text-sm"><Send className="text-info" /> {s.awaitingApproval} post(s) awaiting your approval</Link>}
        </div>
      )}

      <Card className="mt-4">
        <CardTitle icon={<Megaphone size={22} />} title="Active campaigns" subtitle="Slots published in the last 7 days, from provider receipts." action={<Button asChild size="sm" variant="ghost"><Link href="/campaigns">View all →</Link></Button>} />
        {camps.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {camps.map((c) => {
              const pct = c.due ? Math.round((c.done / c.due) * 100) : 0;
              return (
                <li key={c.id}>
                  <Link href={`/campaigns/${c.id}`} className="block rounded-[12px] border border-line bg-elevated/40 p-3 hover:border-muted">
                    <div className="flex items-center justify-between gap-2"><b className="truncate">{c.name}</b>
                      <Badge tone={c.status === "ACTIVE" ? "ok" : c.status === "PAUSED" ? "warn" : "bad"}>{c.status === "ACTIVE" ? "Running" : c.status === "PAUSED" ? "Paused" : "Needs authorization"}</Badge></div>
                    <div className="mt-2 flex items-center gap-3">
                      <div className="progress flex-1" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${c.name}: ${c.done} of ${c.due} slots published in 7 days`}><span style={{ width: `${pct}%` }} /></div>
                      <span className="w-20 text-right text-xs text-muted">{c.done}/{c.due} slots</span>
                    </div>
                    <p className="mt-1.5 text-xs text-muted">Daily slot {c.local_time} {c.timezone}{c.next_at ? ` · next ${fmtDate(c.next_at, ws.timezone)}` : ""}</p>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : <Empty title="No campaigns yet"><Link href="/campaigns/new" className="text-ember underline">Create a recurring campaign</Link>, for example every day at 09:00.</Empty>}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle title="Accepted posts, last 30 days" subtitle="Provider receipts recorded by Torch Growth (not LinkedIn audience analytics)." />
          {s.daily.length ? (
            <div className="flex h-36 items-end gap-1" role="img" aria-label={`${s.published} posts accepted in the last 30 days`}>
              {Array.from({ length: 30 }, (_, i) => {
                const d = new Date(Date.now() - (29 - i) * 864e5).toISOString().slice(0, 10);
                const n = s.daily.find((x) => x.day === d)?.n ?? 0;
                return <div key={d} title={`${d}: ${n}`} className="flex-1 rounded-t-[3px] bg-gradient-to-t from-ember/60 to-ember-2" style={{ height: `${n ? Math.max(8, (n / max) * 100) : 2}%`, opacity: n ? 1 : 0.25 }} />;
              })}
            </div>
          ) : <Empty title="No accepted posts yet">Publish your first post from the Content Studio.</Empty>}
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-muted">Last success</dt><dd className="font-semibold">{s.lastSuccess ? <Link className="hover:text-ember" href={`/posts/${s.lastSuccess.post_id}`}>{fmtDate(s.lastSuccess.accepted_at, ws.timezone)}{s.lastSuccess.is_mock ? " (mock)" : ""}</Link> : "—"}</dd></div>
            <div><dt className="text-muted">Last problem</dt><dd className="font-semibold">{s.lastFailure ? <Link className="hover:text-ember" href={`/posts/${s.lastFailure.post_id}`}>{fmtDate(s.lastFailure.at, ws.timezone)} · {s.lastFailure.to_state}</Link> : "—"}</dd></div>
          </dl>
        </Card>
        <Card id="notifications">
          <CardTitle title="Recent activity" subtitle="Real events from the worker and your actions." action={notes.some((n) => !n.read_at) ? <MarkRead /> : undefined} />
          {notes.length ? (
            <ul className="divide-y divide-line">
              {notes.map((n) => (
                <li key={n.id} className="flex items-start gap-3 py-2.5 text-sm">
                  <Badge tone={SEV[n.severity] ?? "info"} className="mt-0.5 shrink-0">{n.severity}</Badge>
                  <div className="min-w-0 flex-1">
                    {n.entity_type === "post" && n.entity_id ? <Link href={`/posts/${n.entity_id}`} className={`hover:text-ember ${n.read_at ? "text-muted" : ""}`}>{n.message}</Link> : <span className={`whitespace-pre-line break-words ${n.read_at ? "text-muted" : ""}`}>{n.message}</span>}
                    <p className="text-xs text-muted">{fmtDate(n.created_at, ws.timezone)}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty title="No activity yet" />}
        </Card>
      </div>
    </>
  );
}
