import Link from "next/link";
import { Activity, AlertTriangle, CalendarClock, CheckCircle2, CircleSlash, FileText, Link2, PenSquare, Send } from "lucide-react";
import { formatUptime, requireWs, workerStatus } from "@/lib/page";
import { TorchArt } from "@/components/torch";
import { failedJobs } from "@/domain/ops";
import { Megaphone } from "lucide-react";
import { operationalStats } from "@/lib/queries";
import { q } from "@/lib/db";
import { Badge, Button, Card, CardTitle, Empty, fmtDate } from "@/components/ui";
import { MarkRead, StopSwitch } from "./dashboard-actions";
import { q1 } from "@/lib/db";

export const metadata = { title: "Dashboard" };

function Stat({ label, value, icon, href, tone }: { label: string; value: number | string; icon: React.ReactNode; href?: string; tone?: string }) {
  const body = (
    <div className="card flex h-full items-center gap-3 p-4 transition-colors hover:border-ember/40">
      <div className={`icon-tile size-12 shrink-0 ${tone ?? "text-ember"}`}>{icon}</div>
      <div className="min-w-0">
        <p className="text-2xl font-extrabold leading-none">{value}</p>
        <p className="mt-1 text-sm text-muted">{label}</p>
      </div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const SEV: Record<string, "ok" | "warn" | "bad" | "info"> = { success: "ok", warning: "warn", danger: "bad", info: "info" };

export default async function Dashboard() {
  const { ws } = await requireWs();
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
  const botState = stop?.value.stopped ? { tone: "bad" as const, label: "Stopped (emergency stop on)" } : worker.state !== "online" ? { tone: "bad" as const, label: worker.state === "never" ? "Worker never started" : "Worker offline" } : s.activeCampaigns ? { tone: "ok" as const, label: "Active" } : { tone: "warn" as const, label: "Idle: no active campaign" };
  return (
    <>
      <section className="hero mb-4 flex flex-wrap items-center gap-4 p-4 sm:p-6">
        <div className="icon-tile size-16 shrink-0 sm:size-20"><TorchArt idPrefix="hero" className="h-12 w-auto sm:h-16" /></div>
        <div className="relative z-10 min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-[32px]">{ws.name} <span className="text-ember">Growth</span></h1>
          <p className="mt-1 text-sm text-muted sm:text-[15px]">Organic LinkedIn publishing. Every figure below comes from this app&apos;s own records.</p>
        </div>
        <div className="relative z-10 flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line bg-bg/60 px-3 text-sm">
            <span aria-hidden className={`size-2.5 rounded-full ${worker.state === "online" ? "bg-ok shadow-[0_0_8px_#3ddc84]" : "bg-bad"}`} />
            <b className={worker.state === "online" ? "text-ok" : "text-bad"}>{worker.state === "online" ? "Worker running" : worker.state === "offline" ? "Worker offline" : "Worker not started"}</b>
            {worker.state === "online" && <span className="border-l border-line pl-2 text-muted">Uptime {formatUptime(worker.startedAt)}</span>}
          </span>
          <Button asChild variant="primary"><Link href="/studio"><PenSquare size={18} /> Create post</Link></Button>
        </div>
      </section>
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
                    {n.entity_type === "post" && n.entity_id ? <Link href={`/posts/${n.entity_id}`} className={`hover:text-ember ${n.read_at ? "text-muted" : ""}`}>{n.message}</Link> : <span className={n.read_at ? "text-muted" : ""}>{n.message}</span>}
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
