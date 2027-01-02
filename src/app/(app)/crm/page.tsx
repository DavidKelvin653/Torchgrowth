import Link from "next/link";
import { CircleAlert, Clock, Flame, Funnel, Gem, Layers, List, Mail, Phone, Plus, Target, TrendingUp, Upload, Users } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { atLeast } from "@/lib/roles";
import { consentState, getContact, listSegments, pipeline, rescore, rulesText, segmentContacts, STAGES, timeline } from "@/domain/customers";
import { STAGE, isStage, leadNumbers, people, person, segmentsOf, sourceName } from "@/growth/people";
import { Badge, Button, Card, CardTitle, Empty, cn, fmtDate } from "@/components/ui";
import { Kpis, Panel, Screen, changeOf } from "@/components/screen";
import { Kebab } from "@/components/kebab";
import { Pick } from "@/components/charts";
import { customerValue } from "@/domain/value";
import { getPack, getSizes } from "@/orders/packs";
import { SizesForm } from "../orders/fashion/ui";
import { when } from "../campaigns/rows";
import { CustomerValue } from "./value";
import { Face, People } from "./table";
import { AddContact, BirthdayForm, ConsentForm, ContactActions, DealForm, ImportSignups, MoveDeal, NoteForm, SegmentBuilder } from "./forms";

export const metadata = { title: "Audience & Leads" };
const TABS = [["", "Leads", List], ["segments", "Segments", Layers], ["pipeline", "Pipeline", Funnel], ["imports", "Imports", Upload], ["value", "Value", Gem]] as const, SIZE = 12;
const DOT: Record<string, string> = { deal_qualified: "#ff8a1f", deal_created: "#ff8a1f", deal_stage: "#ff8a1f", email_open: "#2f8bff", email_click: "#2f8bff", purchase: "#3ddc84", order: "#3ddc84" };

export default async function Crm({ searchParams }: { searchParams: Promise<{ tab?: string; c?: string; q?: string; stage?: string; p?: string; add?: string }> }) {
  const { ws } = await requireWs(), sp = await searchParams, edit = atLeast(ws.role, "editor"), tab = ["value", "pipeline", "segments", "imports"].includes(sp.tab ?? "") ? sp.tab! : "";
  const head = { icon: Users, title: "Audience & Leads", sub: "Manage your contacts, build audiences and turn leads into customers.", on: tab, tabs: TABS.map(([key, label, icon]) => ({ key, label, icon, href: key ? `/crm?tab=${key}` : "/crm" })), action: edit ? <Button asChild variant="primary" size="lg"><Link href="/crm?add=1#add"><Plus size={22} aria-hidden /> Add Lead</Link></Button> : undefined };
  if (!tab) return <Leads ws={ws} sp={sp} head={head} edit={edit} />;
  const pipe = tab === "pipeline" ? await pipeline(ws.id) : null, segments = tab === "segments" ? await listSegments(ws.id) : [], sizesOf = await Promise.all(segments.map((s) => segmentContacts(ws.id, s.rules, 20000).then((r) => r.length)));
  return <Screen {...head}>
      {tab === "imports" && <div className="grid items-start gap-4 lg:grid-cols-2"><Panel title="Bring in a list" sub="Paste it, or choose an Excel, CSV or phone contacts file." icon={<Upload size={24} aria-hidden />}><p className="mb-3 text-sm text-muted">Torch sends nobody a message because of this. For offers, a customer must first agree to receive them.</p><Button asChild variant="primary"><Link href="/import">Choose a file or paste a list</Link></Button></Panel><Panel title="Sign-ups of your launches" sub="People on a waiting list become subscribers. The words they agreed to are kept with them." icon={<Users size={24} aria-hidden />}><ImportSignups /></Panel></div>}
      {tab === "value" && <CustomerValue v={await customerValue(ws.id)} tz={ws.timezone} />}
      {tab === "pipeline" && pipe && (
        <>
          <p className="mb-3 text-sm text-muted">Win rate: {pipe.winRate === null ? "— (no closed deals yet)" : `${Math.round(pipe.winRate * 100)}%`}. Open deals from a contact's page.</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">{STAGES.map((s) => {
            const st = pipe.stages.find((x) => x.stage === s)!;
            return <section key={s} className="card min-w-0 p-3"><p className="flex items-center justify-between text-sm font-bold capitalize">{s}<Badge>{st.count}</Badge></p>
              <p className="text-xs text-muted">{Object.entries(st.value).map(([c, v]) => `${c} ${v.toLocaleString("en")}`).join(" + ") || "—"}</p>
              <ul className="mt-2 space-y-2">{pipe.deals.filter((d) => d.stage === s).map((d) => <li key={d.id} className="tile p-2 text-sm"><b className="block truncate">{d.title}</b><Link href={`/crm?c=${d.contact_id}`} className="block truncate text-xs text-muted hover:text-ember">{d.contact_name ?? d.contact_email}</Link>
                {d.value && <span className="text-xs">{d.currency} {Number(d.value).toLocaleString("en")}</span>}{!["won", "lost"].includes(s) && <MoveDeal id={d.id} stage={s} />}</li>)}</ul></section>;
          })}</div>
        </>
      )}
      {tab === "segments" && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Card><CardTitle title="Build a segment" subtitle="Segments with a consent rule exclude unsubscribed, STOP, bounced and complaint addresses automatically." /><SegmentBuilder /></Card>
          <Card><CardTitle title="Saved segments" />{segments.length ? <ul className="divide-y divide-line">{segments.map((s, i) => <li key={s.id} className="py-2.5"><span className="flex items-baseline justify-between gap-3"><b>{s.name}</b><span className="shrink-0 text-sm tabular-nums">{sizesOf[i]!.toLocaleString("en-GB")} {sizesOf[i] === 1 ? "person" : "people"}</span></span><span className="block text-sm text-muted">{rulesText(s.rules)}</span></li>)}</ul> : <Empty title="None yet" />}</Card>
        </div>
      )}
  </Screen>;
}

type Head = Omit<Parameters<typeof Screen>[0], "children">;
async function Leads({ ws, sp, head, edit }: { ws: { id: string; role: Parameters<typeof atLeast>[0]; timezone: string }; sp: { c?: string; q?: string; stage?: string; p?: string; add?: string }; head: Head; edit: boolean }) {
  const stage = isStage(sp.stage) ? sp.stage : undefined, page = Math.min(4000, Math.max(0, Math.trunc(Number(sp.p)) || 0)), [list, t] = await Promise.all([people(ws.id, { find: sp.q?.trim().slice(0, 80) || undefined, stage, page, size: SIZE }), leadNumbers(ws.id)]);
  const asked = sp.c && /^[0-9a-f-]{36}$/.test(sp.c) ? sp.c : null, sel = asked || list.rows[0] ? await getContact(ws.id, asked ?? list.rows[0]!.id).catch(() => null) : null, open = Boolean(asked && sel), name = sel ? sel.name ?? sel.email ?? sel.phone ?? "Contact" : "";
  const [who, groups, events] = sel ? await Promise.all([person(ws.id, sel.id), segmentsOf(ws.id, sel.id), timeline(ws.id, sel.id, 40)]) : [undefined, [], []];
  const detail = open && sel ? { consents: await consentState(sel.id), events, why: await rescore(sel.id), deals: await q<{ id: string; title: string; stage: string; value: string | null; currency: string | null }>(`SELECT id, title, stage, value::text, currency FROM deals WHERE contact_id=$1 ORDER BY created_at DESC`, [sel.id]) } : null;
  const sizes = open && sel ? await getSizes(ws.id, sel.id) : null, measures = Boolean(open && sel && (sizes || (await getPack(ws.id))));
  const to = (o: Record<string, string | undefined>) => { const p = new URLSearchParams(Object.entries({ q: sp.q, stage: stage as string | undefined, p: page ? String(page) : undefined, ...o }).filter((x): x is [string, string] => Boolean(x[1]))); return `/crm${p.size ? `?${p}` : ""}`; }, n = (x: number) => x.toLocaleString("en-GB"), pages = Math.ceil(list.total / SIZE), mark = who ? STAGE[who.stage] : null;
  return <Screen {...head}>
    {sp.add && edit && <Panel id="add" title="Add a lead" sub="A name with an email or a phone number is enough. Record consent only if the person really gave it." right={<Link href="/crm" className="text-sm text-ember">Close</Link>}><div className="max-w-xl"><AddContact /></div></Panel>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <Kpis small cols="lg:grid-cols-4" items={[{ label: "Total Leads", value: n(t.leads), icon: Users, change: changeOf(t.leads, t.before) }, { label: "New Leads (7d)", value: n(t.fresh), icon: Flame, change: changeOf(t.fresh, t.freshBefore) }, { label: "Qualified Leads", value: n(t.qualified), icon: Target, change: changeOf(t.qualified, t.qualifiedBefore) }, { label: "Conversion Rate", value: t.leads ? `${((t.customers / t.leads) * 100).toFixed(1)}%` : "—", icon: TrendingUp, change: null, none: `${n(t.customers)} became ${t.customers === 1 ? "a customer" : "customers"}` }]} />
        <Panel title={`Contacts (${n(list.total)})`} right={<div className="flex w-full flex-wrap items-center gap-2 sm:w-auto"><form className="min-w-0 flex-1 basis-44 sm:w-60" role="search"><label><span className="sr-only">Search contacts</span><input name="q" type="search" defaultValue={sp.q} className="input" placeholder="Search contacts…" /></label>{stage && <input type="hidden" name="stage" value={stage} />}</form><Pick name="stage" label="Show" value={stage ?? ""} icon={<Funnel size={16} />} options={[["", "All contacts"], ...Object.entries(STAGE).map(([k, [l]]) => [k, l] as const)]} /></div>}>
          {list.rows.length ? <People key={`${page}${stage}${sp.q}`} edit={edit} chosen={sel?.id ?? null} rows={list.rows.map((r) => ({ id: r.id, name: r.name ?? r.email ?? r.phone ?? "No name", email: r.email, phone: r.phone, stage: STAGE[r.stage][0], tone: STAGE[r.stage][1], source: sourceName(r.platform, r.source), last: r.last ? when(new Date(r.last), ws.timezone) : "—", href: to({ c: r.id }) }))} /> : <Empty title={sp.q || stage ? "No match" : "No contacts yet"}>{sp.q || stage ? <Link href="/crm" className="text-ember underline">Show everyone</Link> : <>Add one, or <Link href="/import" className="text-ember underline">bring in a list</Link>. New chats and orders come in by themselves.</>}</Empty>}
          {pages > 1 && <nav aria-label="Pages" className="mt-3 flex items-center justify-between gap-3 text-sm">{page > 0 ? <Link className="min-h-10 content-center text-ember" href={to({ p: String(page - 1) })}>Newer</Link> : <span />}<span className="text-muted">Page {page + 1} of {pages}</span>{page + 1 < pages ? <Link className="min-h-10 content-center text-ember" href={to({ p: String(page + 1) })}>Older</Link> : <span />}</nav>}
        </Panel>
      </div>
      {sel && who && mark && <section aria-label={`About ${name}`} className={cn("card min-w-0 p-4 sm:p-5", open ? "order-first lg:order-none" : "hidden lg:block")}>
        <div className="flex items-start gap-3.5"><Face name={name} size={62} /><div className="min-w-0 flex-1"><h2 className="break-words text-xl font-bold leading-tight">{name}</h2><span className={cn("pill mt-1.5", mark[1])}><span aria-hidden className="size-2 rounded-full bg-current" />{mark[0]}{who.stage === "qualified" ? " Lead" : ""}</span></div><Kebab name={name} items={[{ label: "Open the record", href: `${to({ c: sel.id })}#record` }, ...(edit && ["new", "lead", "subscriber"].includes(who.stage) ? [{ label: "Mark as qualified", path: "/api/growth", body: { op: "qualify", contactId: sel.id } }] : []), { label: "Write to this person", href: "/messaging?tab=inbox" }, { label: "Download this record", href: `/api/crm/contacts/${sel.id}` }]} /></div>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">{sel.phone && <a href={`tel:${sel.phone}`} className="inline-flex min-h-9 items-center gap-2 hover:text-ember"><Phone size={18} aria-hidden />{sel.phone}</a>}{sel.email && <a href={`mailto:${sel.email}`} className="inline-flex min-h-9 min-w-0 items-center gap-2 break-all hover:text-ember"><Mail size={18} className="shrink-0" aria-hidden />{sel.email}</a>}</div>
        <dl className="mt-3 grid grid-cols-3 divide-x divide-line border-y border-line py-3 text-sm [&>*]:min-w-0 [&>*]:px-3 [&>*:first-child]:pl-0">{[["Source", sourceName(who.platform, who.source)], ["Segment", groups[0] ? `${groups[0]}${groups.length > 1 ? ` +${groups.length - 1}` : ""}` : "None"], ["Created", fmtDate(sel.created_at, ws.timezone, false)]].map(([l, v]) => <div key={l}><dt className="text-fg/75">{l}</dt><dd className="break-words font-medium">{v}</dd></div>)}</dl>
        <h3 className="mt-4 flex items-center gap-2 border-b border-line pb-2.5 font-bold"><Clock size={18} aria-hidden />Activity Timeline</h3>
        {events.length ? <ol className="mt-3">{events.slice(0, open ? 8 : 5).map((e, i, a) => <li key={i} className="relative flex gap-3 pb-4 text-sm">{i < a.length - 1 && <span aria-hidden className="absolute left-[6px] top-4 h-full w-px bg-line" />}<span aria-hidden className="relative mt-1 size-[13px] shrink-0 rounded-full" style={{ background: DOT[e.kind] ?? "#8b95a3" }} /><span className="min-w-0 flex-1 break-words">{e.summary}</span><span className="shrink-0 text-right text-[13px] text-fg/75">{when(new Date(e.occurred_at), ws.timezone)}</span></li>)}</ol> : <p className="mt-3 flex items-center gap-2 text-sm text-muted"><CircleAlert size={16} aria-hidden />Nothing happened yet.</p>}
        {!open && <Link href={to({ c: sel.id })} className="mt-1 inline-flex min-h-10 items-center text-sm text-ember">Open the whole record</Link>}
      </section>}
    </div>
    {sel && detail && <Panel id="record" title={`The record of ${name}`} sub={sel.company ?? undefined}>
                <p className="text-sm">Lead score <b>{detail.why.score}</b>{detail.why.parts.length ? `: ${detail.why.parts.map((p) => `${p.kind.replace(/_/g, " ")} ×${p.n} (${p.points > 0 ? "+" : ""}${p.points})`).join(", ")}` : " (no scored activity in 90 days)"}</p>
                <BirthdayForm key={`${sel.id}${sel.birthday}`} id={sel.id} value={sel.birthday} />
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  <div className="min-w-0"><p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Consent</p>
                    {detail.consents.length ? <ul className="space-y-1 text-sm">{detail.consents.map((k) => <li key={`${k.channel}${k.purpose}`}><Badge tone={k.status === "granted" ? "ok" : "muted"}>{k.channel} {k.purpose}: {k.status}</Badge> <span className="text-xs text-muted">{fmtDate(k.recorded_at, ws.timezone, false)} · {k.source}</span><span className="block text-xs text-muted">{k.evidence}</span></li>)}</ul> : <p className="text-sm text-muted">No consent on record: Mail and WhatsApp will not message this person.</p>}
                    <ConsentForm id={sel.id} hasEmail={Boolean(sel.email)} hasPhone={Boolean(sel.phone)} />
                  </div>
                  <div className="min-w-0"><p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Deals</p>
                    {detail.deals.length ? <ul className="space-y-1 text-sm">{detail.deals.map((d) => <li key={d.id}>{d.title} <Badge>{d.stage}</Badge> {d.value ? `${d.currency ?? ""} ${Number(d.value).toLocaleString("en")}` : ""}</li>)}</ul> : <p className="text-sm text-muted">No deals.</p>}
                    <DealForm contactId={sel.id} />
                  </div>
                </div>
                {measures && <section id="sizes" className="mt-5 scroll-mt-20"><h2 className="font-semibold">Measurements</h2><SizesForm key={sel.id} contactId={sel.id} edits={atLeast(ws.role, "editor")} s={sizes ? { unit: sizes.unit, sizes: sizes.sizes, note: sizes.note ?? "" } : null} /></section>}
<p className="mb-1 mt-4 font-semibold">Everything that happened</p>
                <NoteForm id={sel.id} />
                <ul className="mt-2 space-y-1 text-sm">{detail.events.map((e, k) => <li key={k}><span className="text-xs text-muted">{fmtDate(e.occurred_at, ws.timezone)}</span> · {e.summary}</li>)}</ul>
                <ContactActions id={sel.id} />
    </Panel>}
  </Screen>;
}
