import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { listApprovals } from "@/agents/guardian";
import { listProposals } from "@/domain/proposals";
import { money } from "@/domain/metrics";
import type { Briefing } from "@/domain/briefing";
import type { Week } from "@/domain/week";
import { moneyFinder } from "@/domain/money-finder";
import { atLeast } from "@/lib/roles";
import { FinderRow } from "@/components/finder";
import { proposalView } from "@/lib/proposal-view";
import { ProposalCard } from "@/components/proposal-card";
import { OpButton } from "@/components/op-button";
import { preparedWork } from "@/domain/prepared";
import { Empty, fmtDate } from "@/components/ui";
import { studiosOn } from "@/domain/studios";
import { BriefingSettings } from "./settings";

export const metadata = { title: "Briefing" };

function Figure({ label, now, before, text }: { label: string; now: number; before: number; text: string }) {
  const I = now > before ? ArrowUpRight : now < before ? ArrowDownRight : Minus;
  return <div className="min-w-0"><p className="text-sm text-muted">{label}</p><p className={`mt-1 whitespace-nowrap font-semibold leading-8 tracking-tight ${text.length > 15 ? "text-sm sm:text-xl" : text.length > 11 ? "text-xl" : "text-2xl sm:text-3xl"}`}>{text}</p>
    <p className={`mt-1 flex items-center gap-1 text-sm ${now > before ? "text-ok" : now < before ? "text-bad" : "text-muted"}`}><I size={16} aria-hidden />{before === 0 ? (now === 0 ? "No change" : "None in the period before") : `${Math.round(Math.abs((now - before) / before) * 100)}% ${now >= before ? "up" : "down"}`}</p></div>;
}

const Line = ({ l, r }: { l: string; r: React.ReactNode }) => <li className="flex justify-between gap-4 py-3"><span className="min-w-0 break-words">{l}</span><b className="shrink-0 font-medium">{r}</b></li>;
function WeekView({ w }: { w: Week }) {
  const t = w.torch, v = w.visits, did = t.prepared + t.approved + t.alone + t.reminders > 0;
  return <>
    {w.sold.length > 0 && <section className="mt-10"><h2 className="text-xl font-semibold">Sold and paid</h2><ul className="mt-2 divide-y divide-line">{w.sold.map((s) => <Line key={s.name} l={s.name} r={s.n} />)}</ul>{w.more > 0 && <p className="pt-2 text-sm text-muted">And {w.more} other {w.more === 1 ? "item" : "items"}</p>}</section>}
    {w.missing.length > 0 && <section className="mt-10"><h2 className="text-xl font-semibold">Customers asked for this, and nothing fits</h2><ul className="mt-2 divide-y divide-line">{w.missing.map((m) => <Line key={`${m.price}${m.text}`} l={m.price ? `${m.text}, at a lower price than yours` : m.text} r={m.n === 1 ? "1 person" : `${m.n} people`} />)}</ul><p className="pt-2 text-sm text-muted">When you <Link className="text-ember" href="/sales?v=items">add one that fits</Link>, Torch prepares the message to them.</p></section>}
    {v && <section className="mt-10"><h2 className="text-xl font-semibold">Booked times</h2><ul className="mt-2 divide-y divide-line"><Line l={`${v.word}: newly booked`} r={v.booked} />{v.came + v.missed > 0 && <><Line l="Customer came" r={v.came} /><Line l="Did not come" r={v.missed} /></>}<Line l="In the seven days after" r={v.next} /></ul></section>}
    {did && <section className="mt-10"><h2 className="text-xl font-semibold">What Torch did for you</h2><ul className="mt-2 divide-y divide-line">{t.prepared > 0 && <Line l="Steps prepared" r={t.prepared} />}{t.approved > 0 && <Line l="Done after your yes" r={t.approved} />}{t.alone > 0 && <Line l="Answered or followed up by itself, as you allowed" r={t.alone} />}{t.reminders > 0 && <Line l="Payment reminders sent" r={t.reminders} />}</ul></section>}
  </>;
}

export default async function BriefingPage({ searchParams }: { searchParams: Promise<{ b?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const all = await q<{ id: string; period: "daily" | "weekly"; local_date: Date; created_at: Date }>(`SELECT id, period, local_date, created_at FROM briefings WHERE workspace_id=$1 ORDER BY local_date DESC, period DESC LIMIT 14`, [ws.id]);
  const id = all.find((x) => x.id === sp.b)?.id ?? all[0]?.id;
  const cur = id ? await q1<{ data: Briefing; created_at: Date }>(`SELECT data, created_at FROM briefings WHERE workspace_id=$1 AND id=$2`, [ws.id, id]) : null;
  const settings = await q1<{ daily: boolean; weekly: boolean; hour: number }>(`SELECT daily, weekly, hour FROM briefing_settings WHERE workspace_id=$1`, [ws.id]) ?? { daily: true, weekly: true, hour: 7 };
  const proposals = (await listProposals(ws.id)).filter((p) => p.status === "pending"), [approvals, ready] = await Promise.all([listApprovals(ws.id), preparedWork(ws.id)]), steps = ready.length;
  const rise = await studiosOn(), d = cur?.data, weekly = all.find((x) => x.period === "weekly");
  // Looked up now, not when the briefing was written, so it can never offer something that is already done.
  const [best] = id && id === all[0]?.id ? await moneyFinder(ws.id, 1) : [];
  const actions = <div className="flex flex-wrap gap-2"><OpButton path="/api/briefing" body={{ op: "now", period: "daily" }}>Update daily</OpButton><OpButton path="/api/briefing" body={{ op: "now", period: "weekly" }}>Update weekly</OpButton>{rise && <Link className="inline-flex min-h-11 items-center text-sm font-medium text-ember" href="/rise">Hear it as a morning alarm</Link>}</div>;
  if (!d) return <><h1 className="mb-4 text-3xl font-semibold tracking-tight">Briefing</h1><Empty title="Your first briefing is not ready yet">It arrives at {String(settings.hour).padStart(2, "0")}:00, or create one now.<div className="mt-3 flex justify-center">{actions}</div></Empty><div className="mt-8"><BriefingSettings initial={settings} /></div></>;
  const w = d.week;
  return (
    <div className="mx-auto max-w-4xl">
      <p className="text-sm text-muted">{d.period === "daily" ? "Daily" : "Weekly"} briefing · {d.from === d.to ? d.from : `${d.from} to ${d.to}`}</p>
      <h1 className="mt-1 max-w-2xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{d.headline}</h1>
      {d.period === "daily" && weekly && <p className="mt-2 text-sm"><Link className="text-ember" href={`/briefing?b=${weekly.id}`}>See the last weekly briefing</Link></p>}
      <div className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Figure label="Revenue" now={d.revenue.now} before={d.revenue.before} text={money(d.revenue.now, d.currency)} />
        <Figure label="Sales" now={d.sales.now} before={d.sales.before} text={String(d.sales.now)} />
        <Figure label="New leads" now={d.leads.now} before={d.leads.before} text={String(d.leads.now)} />
        <div><p className="text-sm text-muted">Agent cost</p><p className="mt-1 text-2xl font-semibold leading-8 tracking-tight sm:text-3xl">${d.agentCostUsd.toFixed(2)}</p><p className="mt-1 text-sm text-muted">{d.agentTokens.toLocaleString("en-GB")} tokens</p></div>
      </div>
      {best && <section className="mt-10 rounded-[14px] border border-ember/40 px-4 py-4 sm:px-5" aria-labelledby="best"><h2 id="best" className="text-xl font-semibold">Best next step</h2><FinderRow key={best.key} item={best} primary can={{ act: atLeast(ws.role, "manager"), edit: atLeast(ws.role, "editor") }} /><Link href="/money?view=find" className="text-sm font-medium text-ember">See everything in Money Finder</Link></section>}
      {d.money && (d.money.confirmed.length > 0 || d.money.owed.length > 0 || d.money.review > 0 || d.money.waiting > 0) && <section className="mt-10" aria-labelledby="money"><h2 id="money" className="text-xl font-semibold">Money and customers</h2>
        <ul className="mt-2 divide-y divide-line">
          {d.money.confirmed.length > 0 && <li><Link href="/money" className="flex justify-between gap-4 py-3 hover:text-ember"><span>Payments confirmed</span><b className="font-medium">{d.money.confirmed.join(" + ")}</b></Link></li>}
          {(d.money.afterFollowUp?.length ?? 0) > 0 && <li><Link href="/money?view=recovered" className="flex justify-between gap-4 py-3 hover:text-ember"><span>Paid after follow-up</span><b className="font-medium">{d.money.afterFollowUp!.join(" + ")}</b></Link></li>}
          {d.money.owed.length > 0 && <li><Link href="/money" className="flex justify-between gap-4 py-3 hover:text-ember"><span>Customers owe you</span><span className="text-right"><b className="font-medium">{d.money.owed.join(" + ")}</b>{d.money.late.length > 0 && <span className="block text-sm text-bad">{d.money.late.join(" + ")} is late</span>}</span></Link></li>}
          {d.money.review > 0 && <li><Link href="/money" className="flex justify-between gap-4 py-3 hover:text-ember"><span>Payments to check</span><b className="font-medium">{d.money.review}</b></Link></li>}
          {d.money.waiting > 0 && <li><Link href="/messaging?tab=inbox" className="flex justify-between gap-4 py-3 hover:text-ember"><span>Customers waiting for a reply</span><b className="font-medium">{d.money.waiting}</b></Link></li>}
        </ul></section>}
      {w && <WeekView w={w} />}
      <section className="mt-10" aria-labelledby="decide"><h2 id="decide" className="text-xl font-semibold">Your decisions</h2>
        {steps > 0 && <Link href="/today" className="mt-2 flex justify-between gap-4 border-b border-line py-3 hover:text-ember"><span>Prepared by Torch, ready for your yes</span><b className="font-medium">{steps}</b></Link>}{proposals.length || approvals.length ? <>{proposals.slice(0, 3).map((p) => <ProposalCard key={p.id} p={proposalView(p)} />)}
          {(approvals.length > 0 || proposals.length > 3) && <Link href="/approvals" className="mt-3 inline-block text-sm font-medium text-ember">{approvals.length + Math.max(0, proposals.length - 3)} more waiting in Decisions</Link>}</> : !steps && <p className="mt-2 text-muted">Nothing needs you right now.</p>}</section>
      <div className="mt-10 grid gap-10 sm:grid-cols-2">
        <section><h2 className="text-xl font-semibold">Risks</h2>{d.risks.length ? <ul className="mt-2 divide-y divide-line">{d.risks.map((r, i) => <li key={i}><Link href={r.href} className="block py-3 hover:text-ember"><b className="font-medium">{r.title}</b><span className="block text-sm text-muted">{r.detail}</span></Link></li>)}</ul> : <p className="mt-2 text-muted">No problems found in the recorded data.</p>}</section>
        <section><h2 className="text-xl font-semibold">Missions</h2>{d.active.length || d.finished.length ? <ul className="mt-2 divide-y divide-line">{d.active.map((m) => <li key={m.id}><Link href={`/missions?m=${m.id}`} className="block py-3"><span className="flex justify-between gap-3"><b className="font-medium">{m.title}</b><span className="shrink-0 text-sm text-muted">{m.done} of {m.total}</span></span><span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-elevated"><span className="block h-full bg-ember" style={{ width: `${m.total ? (m.done / m.total) * 100 : 0}%` }} /></span>{m.blocked && <span className="mt-1 block text-sm text-warn">{m.blocked}</span>}</Link></li>)}
          {d.finished.map((m) => <li key={m.id}><Link href={`/missions?m=${m.id}`} className="block py-3"><b className="font-medium">{m.title}</b><span className="block text-sm text-muted">Finished. {m.outcome}</span></Link></li>)}</ul> : <p className="mt-2 text-muted">No missions running. <Link href="/missions" className="text-ember">Start one</Link></p>}</section>
      </div>
      {d.upcoming.length > 0 && <section className="mt-10"><h2 className="text-xl font-semibold">Coming up</h2><ul className="mt-2 divide-y divide-line">{d.upcoming.map((u, i) => <li key={i}><Link href={u.href} className="flex gap-4 py-3 text-sm"><time className="w-32 shrink-0 text-muted">{fmtDate(u.at, ws.timezone)}</time><span className="min-w-0 truncate">{u.what}</span></Link></li>)}</ul></section>}
      <footer className="mt-12 flex flex-wrap items-start justify-between gap-6 border-t border-line pt-6">
        <div><p className="mb-2 text-sm text-muted">Created {fmtDate(cur!.created_at, ws.timezone)}</p>{actions}</div>
        <details className="text-sm"><summary className="cursor-pointer font-medium">Earlier briefings</summary><ul className="mt-2 space-y-1">{all.map((b) => <li key={b.id}><Link href={`/briefing?b=${b.id}`} className="text-muted hover:text-fg">{fmtDate(b.local_date, "UTC", false)} · {b.period}</Link></li>)}</ul></details>
        <BriefingSettings initial={settings} />
      </footer>
    </div>
  );
}
