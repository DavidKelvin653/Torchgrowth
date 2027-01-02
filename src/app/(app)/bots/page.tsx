import { Bot } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { listBots } from "@/domain/bots/runtime";
import { BOTS } from "@/domain/bots/registry";
import { Card, CapabilityBadge, PageHeader, fmtDate } from "@/components/ui";
import { listenOn } from "@/listen/listen";
import { Button } from "@/components/ui";
import Link from "next/link";
import { BotControls } from "./controls";

export const metadata = { title: "Tracking Bots" };

export default async function BotsPage() {
  const { ws } = await requireWs();
  const bots = await listBots(ws.id);
  const runs = await q<{ bot: string; started_at: Date; status: string; summary: string | null; error: string | null; findings: number; units_used: number }>(
    `SELECT DISTINCT ON (bot, rn) bot, started_at, status, summary, error, findings, units_used FROM (
       SELECT *, row_number() OVER (PARTITION BY bot ORDER BY started_at DESC) rn FROM bot_runs WHERE workspace_id=$1) x WHERE rn <= 5 ORDER BY bot, rn`, [ws.id]);
  const avail = await Promise.all(bots.map((b) => BOTS[b.bot].availability(ws.id)));
  return (
    <>
      <PageHeader title="Tracking Bots" subtitle="Ten lightweight bots on the server worker. Each runs on its own schedule, keeps its state and logs every run. They read and analyse; they never publish, spend, like, follow or comment." action={(await listenOn()) ? <Button asChild><Link href="/listen">Open Listening</Link></Button> : undefined} />
      <div className="grid gap-4 xl:grid-cols-2">
        {bots.map((b, i) => {
          const def = BOTS[b.bot];
          const a = avail[i]!;
          const r = runs.filter((x) => x.bot === b.bot);
          return (
            <Card key={b.bot} className={b.enabled ? "ember-glow" : ""}>
              <div className="flex flex-wrap items-start gap-3">
                <span className="icon-tile size-10 text-ember"><Bot size={20} aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-bold">{def.name}</h2>
                  <p className="text-sm text-muted">{def.purpose}</p>
                </div>
                <CapabilityBadge status={a.status} />
              </div>
              {a.status !== "ready" && <p className="mt-2 text-sm text-warn">{a.detail}</p>}
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div><dt className="text-muted">State</dt><dd className="font-semibold">{b.enabled ? "Enabled" : "Off"}</dd></div>
                <div><dt className="text-muted">Last run</dt><dd className="font-semibold">{b.last_run_at ? fmtDate(b.last_run_at, ws.timezone) : "Never"}</dd></div>
                <div><dt className="text-muted">Next run</dt><dd className="font-semibold">{b.enabled && b.next_run_at ? fmtDate(b.next_run_at, ws.timezone) : "—"}</dd></div>
                <div><dt className="text-muted">Errors in a row</dt><dd className={`font-semibold ${b.consecutive_failures ? "text-bad" : ""}`}>{b.consecutive_failures}{b.backoff_until && b.backoff_until > new Date() ? ` (paused until ${fmtDate(b.backoff_until, ws.timezone)})` : ""}</dd></div>
              </dl>
              <BotControls bot={b.bot} enabled={b.enabled} interval={b.interval_minutes} dailyLimit={b.daily_run_limit} config={b.config} />
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-semibold">Run log ({r.length})</summary>
                {r.length ? (
                  <ul className="mt-2 space-y-1.5">{r.map((x, k) => (
                    <li key={k} className="rounded-[8px] border border-line p-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2"><CapabilityBadge status={x.status} /><span className="text-muted">{fmtDate(x.started_at, ws.timezone)} · {x.findings} finding(s) · {x.units_used} API unit(s)</span></div>
                      <p className="mt-1">{x.error ?? x.summary}</p>
                    </li>
                  ))}</ul>
                ) : <p className="mt-2 text-muted">No runs yet.</p>}
              </details>
            </Card>
          );
        })}
      </div>
    </>
  );
}
