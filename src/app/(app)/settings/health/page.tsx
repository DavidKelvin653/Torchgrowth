import Link from "next/link";
import { notFound } from "next/navigation";
import { requireWs, workerStatus } from "@/lib/page";
import { q1 } from "@/lib/db";
import { openAlerts } from "@/ops/alerts";
import { backupView, type Backup } from "@/ops/backup";
import { problems } from "@/ops/errors";
import { openIncidents } from "@/ops/health";
import { Badge, PageHeader, fmtDate } from "@/components/ui";
import { AwayForm, BackupNow, Fixed, KeyBox, PhoneAlerts, Resume, Solve, TellForm } from "./ui";

export const metadata = { title: "Backups and alerts" };
const size = (n: string | null) => { const b = Number(n ?? 0); return b < 1024 ** 2 ? `${Math.max(1, Math.round(b / 1024))} KB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(1)} GB`; };
const PLACE: Record<string, string> = { page: "Page", screen: "Page in the browser", work: "Background work", job: "Background work, tried again", POST: "Saving", GET: "Reading", PUT: "Saving", PATCH: "Saving", DELETE: "Deleting" };
const place = (p: string) => { const [a, ...r] = p.split(" "); return `${PLACE[a!] ?? a} ${r.join(" ")}`; };

/** For the owner of this installation only. */
export default async function Health() {
  const { ws, user } = await requireWs(); if (user.role !== "owner") notFound();
  const [v, alerts, list, incidents, worker, phones] = await Promise.all([backupView(), openAlerts(), problems(), openIncidents(), workerStatus(), q1<{ n: number }>(`SELECT count(*)::int n FROM alert_devices WHERE user_id=$1`, [user.id])]);
  const good = v.list.find((b) => b.status === "ok"), running = v.list.some((b) => b.status === "running"), D = (d: Date | null) => fmtDate(d, ws.timezone), copy = v.list.find((b) => b.away);
  const Row = ({ b }: { b: Backup }) => <li className="border-t border-line py-3"><div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"><p className="font-medium">{D(b.started_at)}</p>{b.status === "ok" ? <Badge tone={b.restored ? "ok" : "info"}>{b.restored ? "Tested" : "Opens again"}</Badge> : <Badge tone={b.status === "failed" ? "bad" : "warn"}>{b.status === "failed" ? "Failed" : "Being made"}</Badge>}</div>
    <p className="break-words text-sm text-muted">{b.status === "ok" ? `${size(b.bytes)}, ${Number(b.row_count).toLocaleString("en")} records, ${b.file_count} files${b.away ? ", also in outside storage" : ""}` : b.problem}</p>{b.restore_note && <p className="break-words text-sm text-muted">{b.restore_note}.</p>}{b.away_note && <p className="break-words text-sm text-warn">Not copied away: {b.away_note}.</p>}
    {b.here && <a className="inline-flex min-h-11 items-center underline underline-offset-2" href={`/api/system/backup?id=${b.id}`} download>Download</a>}</li>;
  const H = "text-lg font-semibold", S = "mt-10 border-t border-line pt-6";
  return <div className="max-w-3xl"><Link href="/settings" className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">Settings</Link><PageHeader title="Backups and alerts" subtitle="Torch copies everything each night, tests the copy and tells you when something breaks" />
    {(alerts.length > 0 || worker.state !== "online") && <section aria-label="Needs attention" className="mt-6 border-l-4 border-bad pl-4"><ul className="space-y-2">{alerts.map((a) => <li key={a.key} className="break-words">{a.message}<span className="block text-sm text-muted">Since {D(a.since)}</span></li>)}{worker.state !== "online" && !alerts.some((a) => a.key === "worker") && <li>The background worker is not running, so no backup can be made.</li>}</ul></section>}
    <section aria-label="Backups" className="mt-8"><h2 className={H}>Backups</h2>
      <p className="mt-1 max-w-prose">{!good ? "No backup yet. The first one is made by itself." : `Last good backup: ${D(good.started_at)}.${good.restored ? " Torch put it back into an empty database and everything was the same." : " Torch opened it again and it was complete."}`}</p>
      <p className="mt-1 max-w-prose text-muted">{copy ? "A copy is in your outside storage, so you can recover even if this server is lost." : "The copies are only on this server. If the server is lost, they are lost too. Download one now and then, or add outside storage below."}</p>
      {v.paused && <div className="mt-4 border-l-4 border-warn pl-4"><p>This Torch was put back from a backup, so it makes no new ones yet. Start them again only if this is your real Torch and not a test copy.</p><Resume /></div>}
      <BackupNow running={running} />{v.list.length > 0 && <ul className="mt-4">{v.list.slice(0, 3).map((b) => <Row key={b.id} b={b} />)}</ul>}
      {v.list.length > 3 && <details className="border-t border-line"><summary className="flex min-h-12 cursor-pointer items-center font-medium">Earlier backups ({v.list.length - 3})</summary><ul>{v.list.slice(3).map((b) => <Row key={b.id} b={b} />)}</ul></details>}</section>
    <section aria-label="Recovery key" className={S}><h2 className={H}>Recovery key</h2><p className="mt-1 max-w-prose">{v.saved ? "You said that you saved it." : "Backups are locked. Save this key outside Torch, or nobody can open them if this server is lost."}</p><p className="mt-1 max-w-prose text-muted">Also keep a copy of the setting TOKEN_ENCRYPTION_KEY from your hosting. Without it you must connect your accounts again after a recovery.</p><KeyBox saved={v.saved} /></section>
    <section aria-label="Alerts" className={S}><h2 className={H}>Alerts on your phone</h2><p className="mt-1 max-w-prose text-muted">Free. You hear about a failed backup, a stopped worker or a new problem, once and not again and again. Alerts always show in Torch too.</p><PhoneAlerts phones={phones?.n ?? 0} /></section>
    <section aria-label="Problems" className={S}><h2 className={H}>Problems{list.length > 0 && ` (${list.length})`}</h2><p className="mt-1 max-w-prose text-muted">Without names, numbers or messages of customers.</p>{list.length ? <ul className="mt-3">{list.map((p) => <li key={p.id} className="border-t border-line py-3"><p className="break-words font-medium">{place(p.place)}</p><p className="break-words text-sm">{p.message}</p><p className="text-sm text-muted">{p.seen === 1 ? "Once" : `${p.seen} times`}, last {D(p.last_at)}</p><Fixed id={p.id} /></li>)}</ul> : <p className="mt-3">None in the last 14 days.</p>}</section>
    <section aria-label="Status page" className={S}><h2 className={H}>Status page</h2><p className="mt-1 max-w-prose text-muted">Anyone can see whether Torch works, also when they cannot sign in.</p><a className="inline-flex min-h-11 items-center underline underline-offset-2" href="/status" target="_blank" rel="noreferrer">Open the status page</a>
      {incidents.map((i) => <article key={i.id} className="border-t border-line py-4"><p className="whitespace-pre-wrap break-words">{i.message}</p><p className="text-sm text-muted">Shown since {D(i.started_at)}</p><Solve id={i.id} /></article>)}<TellForm /></section>
    <details className={S}><summary className="flex min-h-12 cursor-pointer items-center font-medium">Outside storage{v.away ? `: ${v.away.bucket}` : ""}</summary><p className="max-w-prose text-muted">Any storage that works like Amazon S3, for example Cloudflare R2 or Backblaze B2. You need your own account there, and it may cost money above their free amount. Torch keeps 14 copies.</p><AwayForm away={v.away} /></details></div>;
}
