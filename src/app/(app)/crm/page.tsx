import Link from "next/link";
import { Contact, Gem, Handshake, Users } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { atLeast } from "@/lib/roles";
import { consentState, getContact, listSegments, pipeline, rescore, searchContacts, STAGES, timeline } from "@/domain/customers";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { customerValue } from "@/domain/value";
import { getPack, getSizes } from "@/orders/packs";
import { SizesForm } from "../orders/fashion/ui";
import { CustomerValue } from "./value";
import { AddContact, BirthdayForm, ConsentForm, ContactActions, DealForm, ImportSignups, MoveDeal, NoteForm, SegmentBuilder } from "./forms";

export const metadata = { title: "Customers" };
const LC: Record<string, "ok" | "info" | "muted" | "warn"> = { customer: "ok", lead: "info", subscriber: "muted", churned: "warn" };

export default async function Crm({ searchParams }: { searchParams: Promise<{ tab?: string; c?: string; q?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const tab = ["value", "pipeline", "segments"].includes(sp.tab ?? "") ? sp.tab! : "contacts";
  const contacts = tab === "contacts" ? await searchContacts(ws.id, { query: sp.q, limit: 100 }) : [];
  const sel = sp.c && /^[0-9a-f-]{36}$/.test(sp.c) ? await getContact(ws.id, sp.c).catch(() => null) : null;
  const detail = sel ? { consents: await consentState(sel.id), events: await timeline(ws.id, sel.id, 40), why: await rescore(sel.id), deals: await q<{ id: string; title: string; stage: string; value: string | null; currency: string | null }>(`SELECT id, title, stage, value::text, currency FROM deals WHERE contact_id=$1 ORDER BY created_at DESC`, [sel.id]) } : null;
  const sizes = sel ? await getSizes(ws.id, sel.id) : null, measures = Boolean(sel && (sizes || (await getPack(ws.id))));
  const totals = await q<{ lifecycle: string; n: number }>(`SELECT lifecycle, count(*)::int n FROM contacts WHERE workspace_id=$1 GROUP BY 1`, [ws.id]);
  const pipe = tab === "pipeline" ? await pipeline(ws.id) : null;
  const segments = tab === "segments" ? await listSegments(ws.id) : [];
  const tabs = [["contacts", "Contacts", Users], ["value", "Value", Gem], ["pipeline", "Pipeline", Handshake], ["segments", "Segments", Contact]] as const;
  return (
    <>
      <PageHeader title="Customers" subtitle="One record per person across sign-ups, email, WhatsApp, sales and support, with consent evidence. Agents (CRM and Sales) only see masked emails and phone numbers." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tabs.map(([k, l, I]) => <Link key={k} href={`/crm?tab=${k}`} aria-current={tab === k ? "page" : undefined} className={`chip !min-h-10 ${tab === k ? "chip-on" : ""}`}><I size={15} aria-hidden />{l}</Link>)}
        <span className="ml-auto text-sm text-muted">{totals.map((t) => `${t.n} ${t.lifecycle}${t.n === 1 ? "" : "s"}`).join(" · ") || "No contacts yet"}</span>
      </div>
      {tab === "contacts" && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0 space-y-4">
            <Card>
              <form className="mb-3 flex gap-2"><label className="min-w-0 flex-1"><span className="sr-only">Search contacts</span><input name="q" defaultValue={sp.q} className="input" placeholder="Search name, email, phone or company" /></label><input type="hidden" name="tab" value="contacts" /></form>
              {contacts.length ? <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm"><thead className="text-xs text-muted"><tr><th className="py-1.5">Contact</th><th>Stage</th><th>Score</th><th>Tags</th><th>Last activity</th></tr></thead>
                <tbody className="divide-y divide-line">{contacts.map((c) => (
                  <tr key={c.id} className={c.id === sel?.id ? "bg-white/[.04]" : ""}><td className="py-1.5"><Link className="font-semibold hover:text-ember" href={`/crm?c=${c.id}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ""}`}>{c.name ?? c.email ?? c.phone}</Link><span className="block text-xs text-muted">{[c.email, c.phone].filter(Boolean).join(" · ")}</span></td>
                    <td><Badge tone={LC[c.lifecycle]}>{c.lifecycle}</Badge></td><td className="tabular-nums">{c.score}</td><td className="text-xs">{c.tags.join(", ")}</td><td className="text-xs text-muted">{c.last_activity_at ? fmtDate(c.last_activity_at, ws.timezone, false) : "—"}</td></tr>))}</tbody></table></div>
                : <Empty title={sp.q ? "No match" : "No contacts yet"}>Add one, or import your launch waiting-list sign-ups (with their recorded consent).</Empty>}
            </Card>
            {sel && detail && (
              <Card>
                <CardTitle title={sel.name ?? sel.email ?? sel.phone ?? "Contact"} subtitle={[sel.email, sel.phone, sel.company].filter(Boolean).join(" · ")} action={<Badge tone={LC[sel.lifecycle]}>{sel.lifecycle}</Badge>} />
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
                <p className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wider text-muted">Timeline</p>
                <NoteForm id={sel.id} />
                <ul className="mt-2 space-y-1 text-sm">{detail.events.map((e, k) => <li key={k}><span className="text-xs text-muted">{fmtDate(e.occurred_at, ws.timezone)}</span> · {e.summary}</li>)}</ul>
                <ContactActions id={sel.id} />
              </Card>
            )}
          </div>
          <div className="min-w-0 space-y-4">
            <Card><CardTitle title="Add a contact" subtitle="Record consent only if the person actually gave it, and how." /><AddContact /></Card>
            <Card><CardTitle title="Import sign-ups" subtitle="Launch waiting-list sign-ups become subscribers with the consent text they ticked as evidence." /><ImportSignups /></Card>
          </div>
        </div>
      )}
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
          <Card><CardTitle title="Saved segments" />{segments.length ? <ul className="space-y-1.5 text-sm">{segments.map((s) => <li key={s.id}><b>{s.name}</b><span className="block text-xs text-muted">{JSON.stringify(s.rules)}</span></li>)}</ul> : <Empty title="None yet" />}</Card>
        </div>
      )}
    </>
  );
}
