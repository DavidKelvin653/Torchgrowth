import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, Minus } from "lucide-react";
import { Badge, PageHeader, fmtDate } from "@/components/ui";
import { OpButton } from "@/components/op-button";
import { show } from "@/lib/minor";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { isUuid } from "@/lib/workspace";
import { studiosOn } from "@/domain/studios";
import { freeLaunches, fullView, listJoint, PAUSED } from "@/joint/joint";
import { STATUSES } from "@/partners/terms";
import { ApproveOffer, GiveTo, Goals, NewMission, PassOn, Share } from "./forms";

export const metadata = { title: "Shared missions" };
const STATE = { draft: ["muted", "Not started"], active: ["ok", "Running"], paused: ["warn", "Paused"], ended: ["muted", "Ended"] } as const;
const P = "/api/joint";

/** One campaign that Growth and Business run together, from the approved offer to paid orders. Nothing is sent or spent from here. */
export default async function Joint({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { ws } = await requireWs(), { m } = await searchParams, [on, list] = await Promise.all([studiosOn(), listJoint(ws.id)]); if (!on && !list.length) redirect("/");
  const edit = atLeast(ws.role, "editor"), manage = atLeast(ws.role, "manager"), day = (d: string) => fmtDate(`${d}T12:00:00Z`, ws.timezone, false), v = isUuid(m) ? await fullView(ws.id, m).catch((e: { status?: number }) => { if (e.status === 404) return null; throw e; }) : null;
  if (!v) {
    const launches = on && edit ? await freeLaunches(ws.id) : [];
    return <div className="max-w-3xl"><PageHeader title="Shared missions" subtitle="One campaign from the offer you approve, to the people who join, to the orders they pay." />
      {list.length > 0 && <ul className="mt-6 divide-y divide-line border-y border-line">{list.map((x) => <li key={x.id}><Link href={`/joint?m=${x.id}`} className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-1 py-3 hover:bg-elevated/50 sm:px-2"><span className="min-w-0 flex-1 basis-52"><b className="block truncate font-medium">{x.title}</b><span className="block truncate text-sm text-muted">{x.product}, until {day(x.ends_on)}</span></span><Badge tone={STATE[x.status][0]}>{STATE[x.status][1]}</Badge></Link></li>)}</ul>}
      {launches.length > 0 ? <section className="mt-8"><h2 className="mb-3 text-lg font-semibold">New mission</h2><NewMission launches={launches} /></section>
        : on && edit && <p className="mt-6 text-muted">{list.length ? "Every launch has its mission." : "A shared mission follows a launch."} <Link href="/launches" className="font-medium text-ember">Make a launch</Link></p>}</div>;
  }
  const r = v.results, sum = (n: number) => show(n, v.currency), live = v.status !== "ended", offerOk = v.offer && v.block !== "offer_changed", reason = v.pause_reason ?? (v.status === "active" ? v.block : null);
  return <div className="max-w-3xl"><Link href="/joint" className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">All shared missions</Link>
    <PageHeader title={v.title} subtitle={`${v.product}, ${day(v.starts_on)} to ${day(v.ends_on)} (${v.timezone} time). ${v.owner ? `${v.owner} answers for it.` : "Nobody answers for it."}`} action={<Badge tone={STATE[v.status][0]}>{STATE[v.status][1]}</Badge>} />
    {reason && <p role="status" className="mt-4 border-l-2 border-warn pl-4"><b className="block font-medium">Posts of this launch are on hold</b>{PAUSED[reason]}</p>}
    <p className="mt-4 text-lg">{v.next}</p>
    {live && <div className="mt-4 flex flex-wrap gap-2">{manage && v.status !== "active" && !v.block && <OpButton path={P} body={{ op: "start", id: v.id }} variant="primary" size="md">{v.status === "draft" ? "Start mission" : "Start again"}</OpButton>}{edit && v.status === "active" && <OpButton path={P} body={{ op: "pause", id: v.id }} size="md">Pause</OpButton>}{manage && v.status !== "draft" && <OpButton path={P} body={{ op: "end", id: v.id }} variant="ghost" size="md" ask="End this mission? Posts you already approved for the launch are then no longer held.">End mission</OpButton>}</div>}

    <section className="mt-10"><h2 className="text-lg font-semibold">What came of it</h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">{[["Joined the list", v.counts.signups], ["Now in Customers", v.counts.leads], ["Paid orders", r.orders], ["Sales after refunds", sum(r.net)]].map(([k, n]) => <div key={k} className="min-w-0"><dt className="text-sm text-muted">{k}</dt><dd className="tile-figure font-bold tabular-nums">{n}</dd></div>)}</dl>
      <div className="mt-5 h-2 overflow-hidden rounded-full bg-elevated" role="progressbar" aria-label="Of the sales you hope for" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.floor((r.net / v.target) * 100))}><div className="h-full bg-ember" style={{ width: `${Math.min(100, Math.max(0, (r.net / v.target) * 100))}%` }} /></div><p className="mt-1.5 text-sm text-muted">{Math.floor((r.net / v.target) * 100)}% of the {sum(v.target)} you hope for</p>
      <dl className="mt-5 divide-y divide-line border-y border-line">{[["Paid", r.gross], [r.refunded ? `Given back on ${r.refunded} ${r.refunded === 1 ? "order" : "orders"}` : "Given back", -r.refunds], ["What the goods cost you", -r.goods], ["Campaign costs", -r.direct]].map(([k, n]) => <div key={k} className="flex flex-wrap justify-between gap-x-4 py-2.5"><dt>{k}</dt><dd className="tabular-nums">{sum(Number(n) || 0)}</dd></div>)}<div className="flex flex-wrap justify-between gap-x-4 py-2.5 font-semibold"><dt>{r.missing.length ? "Left, at most" : "Left"}</dt><dd className="tabular-nums">{sum(r.left)}</dd></div></dl>
      {r.missing.length > 0 && <div className="mt-3 text-sm"><p className="font-medium">Not complete yet</p><ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">{r.missing.map((x) => <li key={x}>{x}</li>)}</ul>{edit && <Link href="/attribution" className="mt-1 inline-flex min-h-11 items-center text-ember">Enter campaign costs</Link>}</div>}
      <p className="mt-3 max-w-prose text-sm text-muted">An order counts when it came through a link of this launch ({r.byLink}), or when the buyer had joined the list up to {v.window_days} days before ({r.byList}). That does not prove the campaign made them buy. {v.baseline === null ? (v.status === "draft" ? "" : "There are no sales on record from long enough ago to compare with.") : `All sales of ${v.product} in this time: ${sum(v.allSales)}. In as many days before it: ${sum(v.baseline)}.`}</p></section>

    <section className="mt-10"><h2 className="text-lg font-semibold">Steps</h2><div className="mt-2 grid gap-x-10 gap-y-6 sm:grid-cols-2">{(["Business", "Growth"] as const).map((s) => <div key={s}><h3 className="text-sm text-muted">{s}</h3><ul className="divide-y divide-line">{v.steps.filter((x) => x.studio === s).map((x) => <li key={x.label}><Link href={x.href} className="flex min-h-11 items-center gap-3 py-2">{x.done ? <Check size={18} className="shrink-0 text-ok" aria-label="Done" /> : <Minus size={18} className="shrink-0 text-muted" aria-label="Not yet" />}<span>{x.label}</span></Link></li>)}</ul></div>)}</div>
      {v.counts.leads > 0 && <p className="mt-3 text-sm text-muted">From the list: {v.counts.added} new, {v.counts.known} already in Customers{v.counts.blocked ? `, ${v.counts.blocked} asked earlier for no messages and still ${v.counts.blocked === 1 ? "gets" : "get"} none` : ""}. Everyone is brought in once.</p>}</section>

    <section id="offer" className="mt-10 scroll-mt-24"><h2 className="text-lg font-semibold">The offer</h2>
      <p className="mt-1 text-sm text-muted">{offerOk ? `Approved ${fmtDate(v.offer!.approved_at, ws.timezone)}${v.offer!.by ? ` by ${v.offer!.by}` : ""}. At most ${v.offer!.max_discount}% off.${v.goods.free === null ? "" : ` Pauses when fewer than ${v.offer!.min_stock} are left.`}` : v.offer ? "The terms changed after the last approval, so it no longer counts." : "Not approved yet. Nothing of this launch is posted before."}</p>
      <ul className="mt-3 divide-y divide-line border-y border-line">{v.goods.terms.slice(0, 40).map((t) => <li key={t.id ?? "one"} className="flex flex-wrap justify-between gap-x-4 py-2.5"><span>{t.name || v.product}</span><span className="tabular-nums">{t.price === null ? "No price yet" : sum(t.price)}<span className="text-muted">, costs you {t.cost === null ? "unknown" : sum(t.cost)}</span></span></li>)}</ul>{v.goods.terms.length > 40 && <p className="mt-2 text-sm text-muted">And {v.goods.terms.length - 40} more</p>}
      <p className="mt-2 text-sm text-muted">{v.room === null ? "Without a cost for every option, Torch cannot tell which discount sells at a loss." : `Up to ${v.room}% off still covers what it costs you.`} {v.goods.free === null ? "Stock is not counted for this product." : `${v.goods.free} can be sold now.`} A limit gives nobody a discount.</p>
      {live && manage && <><ApproveOffer key={JSON.stringify(v.goods.terms)} id={v.id} terms={v.goods.terms} room={v.room} free={v.goods.free} discount={v.offer?.max_discount ?? 0} keep={v.offer?.min_stock ?? 1} again={Boolean(offerOk)} />{v.offer && <div className="mt-3"><OpButton path={P} body={{ op: "withdraw", id: v.id }} variant="ghost" ask="Take back the approval? Posts of this launch then wait.">Take back approval</OpButton></div>}</>}</section>

    <section className="mt-10"><h2 className="text-lg font-semibold">Goals</h2><p className="mt-1 text-sm text-muted">Entered costs so far: {sum(v.spent)} of at most {sum(v.max_spend)}. When they reach the limit, the mission pauses.</p>{live && manage && <Goals key={`${v.target}:${v.max_spend}:${v.ends_on}`} id={v.id} target={v.target} max={v.max_spend} endsOn={v.ends_on} />}</section>

    <section className="mt-10"><h2 className="text-lg font-semibold">Complaints and partners</h2><p className="mt-1 max-w-prose text-sm text-muted">A complaint goes to support as a ticket. Somebody who wants to work with you goes to Partnerships. Nobody is written to from here.</p>
      {v.cases.length > 0 && <ul className="mt-3 divide-y divide-line border-y border-line">{v.cases.map((x) => <li key={x.id}><Link href={x.partner ? `/partners?p=${x.partner.id}` : "/messaging?tab=tickets"} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 py-2.5"><span className="min-w-0 flex-1 basis-52 break-words">{x.partner?.name ?? x.ticket!.subject}{x.note && <span className="block text-sm text-muted">{x.note}</span>}</span><span className="text-sm text-muted">{x.partner ? STATUSES[x.partner.status] : `${x.ticket!.priority === "urgent" ? "Urgent, " : ""}${{ open: "open", pending: "waiting", resolved: "solved", closed: "closed" }[x.ticket!.status] ?? x.ticket!.status}`}</span></Link></li>)}</ul>}
      {edit && <PassOn id={v.id} people={v.buyers} live={live} />}</section>
    {live && manage && v.team.length > 1 && <section className="mt-10"><h2 className="text-lg font-semibold">Who answers for it</h2><GiveTo id={v.id} team={v.team} now={v.owner_id} /></section>}

    <section className="mt-10"><h2 className="text-lg font-semibold">People who see only their own customers</h2><p className="mt-1 max-w-prose text-sm text-muted">They will see whether they may promote it, the price, the page, what may be said, how many joined and how many paid. They will not see costs, sums of money, limits or other people&apos;s customers. Stopping works at once.</p>
      {v.people.length ? (ws.role === "owner" ? <Share id={v.id} people={v.people} /> : <p className="mt-2 text-sm">{v.people.filter((p) => p.on).map((p) => p.email).join(", ") || "Shared with nobody"}. Only the owner can change this.</p>) : <p className="mt-2 text-sm">Nobody has that role yet. <Link href="/people" className="text-ember">Invite someone</Link></p>}
      {v.ideas.length > 0 && <><h3 className="mt-6 font-semibold">Post ideas</h3><ul className="divide-y divide-line">{v.ideas.map((i) => <li key={i.id} className="flex flex-wrap items-start gap-3 py-3"><span className="min-w-0 flex-1 basis-60"><span className="block whitespace-pre-wrap break-words">{i.body}</span><span className="text-sm text-muted">{i.by ?? "Someone who left"}, {fmtDate(i.created_at, ws.timezone)}</span></span>{i.done ? <span className="text-sm text-muted">Done</span> : edit && <OpButton path={P} body={{ op: "idea", id: v.id, idea: i.id }} variant="ghost">Mark as done</OpButton>}</li>)}</ul></>}</section>
  </div>;
}
