import Link from "next/link";
import { Clock, FlaskConical, Inbox, Mail, MessageCircle, Repeat, Send, Ticket } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { env } from "@/lib/env";
import { campaignReport, dnsRecords, getChannel } from "@/messaging/core";
import { listThreads, listTickets, threadMessages } from "@/messaging/inbox";
import { costSummary, holdingReply, inboxSettings } from "@/messaging/service";
import { atLeast } from "@/lib/roles";
import { CareSettings, SyncTemplates } from "./care";
import { AutoReplies, VoiceNotes } from "./auto";
import { voiceDraft, voiceProviders } from "@/messaging/voice";
import { listReplies } from "@/orders/packs";
import { QuickReplies } from "../orders/fashion/ui";
import { preparedWork } from "@/domain/prepared";
import { Prepared } from "../today/prepared";
import { autoRules, autoSummary } from "@/messaging/auto-reply";
import { listSegments } from "@/domain/customers";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { CampaignControls, ChannelActions, ChannelSetup, NewCampaign, NewSequence, NewTicket, ReplyBox, ReviewTemplate, SequenceToggle, SimulateInbound, TemplateForm, ThreadActions, TicketActions } from "./forms";

export const metadata = { title: "Mail & WhatsApp" };
const TABS = [["channels", "Channels", Send], ["templates", "Templates", Mail], ["campaigns", "Campaigns", MessageCircle], ["sequences", "Sequences", Repeat], ["inbox", "Inbox", Inbox], ["tickets", "Tickets", Ticket], ["care", "Replies and costs", Clock], ["simulator", "Simulator", FlaskConical]] as const;
const ST: Record<string, "ok" | "warn" | "bad" | "info" | "muted"> = { approved: "ok", draft: "muted", pending: "warn", rejected: "bad", scheduled: "info", sending: "info", sent: "ok", paused: "warn", cancelled: "muted", active: "ok", ready: "ok", setup: "warn", open: "warn", resolved: "ok", closed: "muted" };

export default async function Messaging({ searchParams }: { searchParams: Promise<{ tab?: string; c?: string; t?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "channels";
  const [email, wa] = await Promise.all([getChannel(ws.id, "email"), getChannel(ws.id, "whatsapp")]);
  const templates = await q<{ id: string; channel: string; name: string; category: string; language: string; subject: string | null; body: string; status: string; review_note: string | null; review_simulated: boolean }>(`SELECT id, channel, name, category, language, subject, body, status, review_note, review_simulated FROM message_templates WHERE workspace_id=$1 ORDER BY channel, updated_at DESC`, [ws.id]);
  const live = env().MESSAGING_LIVE_ENABLED;
  const simBanner = <div role="note" className="mb-4 rounded-[14px] border border-info/40 bg-info/10 p-3 text-sm"><b>Simulation mode.</b> Messages are built, consent-checked, scheduled and tracked exactly as for real, but nothing leaves this server. Delivery outcomes come from the simulator (test addresses containing “bounce” or “complaint”, WhatsApp numbers ending 0000 fail); clicks and unsubscribes count only when someone really uses the links in the Simulator tab. Live sending is {live ? "enabled on this server but needs your per-channel authorization" : "disabled on this server"}.</div>;
  return (
    <>
      <PageHeader title="Mail & WhatsApp" subtitle="Consent-based email and WhatsApp for Mail, WhatsApp and Support: templates, campaigns, sequences, a shared inbox and tickets. Every send needs your approval, except the automatic answers you switch on." />
      <nav className="mb-4 flex gap-2 overflow-x-auto pb-1" aria-label="Messaging sections">{TABS.map(([k, l, I]) => <Link key={k} href={`/messaging?tab=${k}`} aria-current={tab === k ? "page" : undefined} className={`chip shrink-0 !min-h-10 ${tab === k ? "chip-on" : ""}`}><I size={15} aria-hidden />{l}</Link>)}</nav>
      {simBanner}
      {tab === "channels" && <div className="grid gap-4 xl:grid-cols-2">{([["email", email], ["whatsapp", wa]] as const).map(([k, ch]) => (
        <Card key={k}>
          <CardTitle icon={k === "email" ? <Mail size={20} /> : <MessageCircle size={20} />} title={k === "email" ? "Email" : "WhatsApp"} action={ch ? <Badge tone={ST[ch.status]}>{ch.provider === "simulated" ? "simulation" : ch.provider} · {ch.status}</Badge> : <Badge>not set up</Badge>} />
          <ChannelSetup channel={k} current={ch ? { provider: ch.provider, displayName: ch.display_name, fromEmail: ch.from_email, replyTo: ch.reply_to, postalAddress: ch.postal_address, phoneDisplay: ch.phone_display, phoneNumberId: ch.phone_number_id, wabaId: ch.waba_id, dailyLimit: ch.daily_limit, weeklyMarketingCap: ch.weekly_marketing_cap } : null} />
          {ch && k === "email" && <div className="mt-3 text-sm"><p className="font-semibold">Domain authentication {ch.domain_verified_at ? <Badge tone="ok">{ch.provider === "simulated" ? "verified (simulated)" : "verified"}</Badge> : <Badge tone="warn">not verified</Badge>}</p>
            <ul className="mt-1 space-y-1 text-xs">{dnsRecords(ch).map((r) => <li key={r.host}><code>{r.type} {r.host}</code> → <code>{r.value}</code> <span className="text-muted">({r.purpose})</span></li>)}</ul></div>}
          {ch && k === "whatsapp" && <p className="mt-3 text-xs text-muted">Webhook URL for Meta: <code>{env().APP_BASE_URL.replace(/\/$/, "")}/api/webhooks/whatsapp/{ch.id}</code> · verify token <code>{ch.webhook_verify_token}</code></p>}
          {ch && k === "email" && ch.provider !== "simulated" && <p className="mt-3 text-xs text-muted">Event webhook URL: <code>{env().APP_BASE_URL.replace(/\/$/, "")}/api/webhooks/email/{ch.id}</code></p>}
          {ch && <ChannelActions channel={k} status={ch.status} simulated={ch.provider === "simulated"} verified={Boolean(ch.domain_verified_at) || k === "whatsapp"} liveEnabled={live} liveAuthorized={Boolean(ch.live_authorized_at)} />}
        </Card>))}</div>}
      {tab === "templates" && <SyncTemplates live={wa?.provider === "meta_cloud"} />}
      {tab === "templates" && <div className="grid gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
        <Card><CardTitle title="New template" subtitle="Variables: {{first_name}}, {{name}}, {{company}}, {{brand}}; fallback {{first_name|there}}." /><TemplateForm /></Card>
        <Card>{templates.length ? <ul className="space-y-3">{templates.map((t) => <li key={t.id} className="rounded-[12px] border border-line p-3 text-sm">
          <p className="flex flex-wrap items-center gap-2"><b>{t.name}</b><Badge>{t.channel}</Badge><Badge>{t.category}</Badge><Badge>{t.language}</Badge><Badge tone={ST[t.status]}>{t.status}{t.status === "approved" && t.channel === "whatsapp" && t.review_simulated ? " (simulated review)" : ""}</Badge></p>
          {t.subject && <p className="mt-1"><span className="text-muted">Subject:</span> {t.subject}</p>}<p className="mt-1 whitespace-pre-wrap text-muted">{t.body.slice(0, 400)}</p>{t.review_note && <p className="mt-1 text-xs">{t.review_note}</p>}
          {t.status === "draft" && <ReviewTemplate id={t.id} channel={t.channel} live={t.channel === "whatsapp" && wa?.provider === "meta_cloud"} />}</li>)}</ul> : <Empty title="No templates yet">Create one, or ask Mail or WhatsApp in the Arena to draft it.</Empty>}</Card>
      </div>}
      {tab === "campaigns" && <CampaignsTab wsId={ws.id} tz={ws.timezone} templates={templates.filter((t) => t.status === "approved").map((t) => ({ id: t.id, channel: t.channel, name: t.name }))} segments={(await listSegments(ws.id)).map((s) => ({ id: s.id, name: s.name }))} />}
      {tab === "sequences" && <SequencesTab wsId={ws.id} templates={templates.map((t) => ({ id: t.id, channel: t.channel, name: `${t.name} (${t.status})` }))} />}
      {tab === "care" && <CareTab wsId={ws.id} tz={ws.timezone} manage={atLeast(ws.role, "manager")} owner={ws.role === "owner"} />}
      {tab === "inbox" && <InboxTab wsId={ws.id} tz={ws.timezone} selected={sp.t} manage={atLeast(ws.role, "manager")} />}
      {tab === "tickets" && <TicketsTab wsId={ws.id} tz={ws.timezone} />}
      {tab === "simulator" && <SimulatorTab wsId={ws.id} tz={ws.timezone} />}
    </>
  );
}

async function CampaignsTab({ wsId, tz, templates, segments }: { wsId: string; tz: string; templates: { id: string; channel: string; name: string }[]; segments: { id: string; name: string }[] }) {
  const camps = await q<{ id: string }>(`SELECT id FROM message_campaigns WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 30`, [wsId]);
  const reports = await Promise.all(camps.map((c) => campaignReport(wsId, c.id)));
  return <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
    <Card><CardTitle title="New campaign" subtitle="Reaches only contacts with consent for the template's purpose, never suppressed addresses." />{templates.length ? <NewCampaign templates={templates} segments={segments} /> : <Empty title="Approve a template first" />}</Card>
    <div className="min-w-0 space-y-3">{reports.length ? reports.map((r) => <Card key={r.campaign.id}>
      <p className="flex flex-wrap items-center gap-2"><b>{r.campaign.name}</b><Badge>{r.campaign.channel}</Badge><Badge tone={ST[r.campaign.status]}>{r.campaign.status}</Badge>{r.simulated && <Badge tone="info">SIMULATED</Badge>}{r.campaign.scheduledAt && <span className="text-xs text-muted">{fmtDate(r.campaign.scheduledAt, tz)}</span>}</p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-sm sm:grid-cols-6">{[["Sent", r.sent], ["Delivered", r.delivered], ["Bounced", r.bounced], ["Clicked", r.clicked], ["Unsubscribed", r.unsubscribed], ["Blocked", r.blocked]].map(([k, v]) => <div key={k} className="rounded-[10px] border border-line p-2"><p className="text-xs text-muted">{k}</p><b className="tabular-nums">{v}</b></div>)}</div>
      <p className="mt-2 text-xs text-muted">Delivery {r.deliveryRate ?? "—"}% · clicks {r.clickRate ?? "—"}% · unsubscribes {r.unsubscribeRate ?? "—"}%{r.blockedReasons.length ? ` · held: ${r.blockedReasons.map((b) => `${b.reason} (${b.n})`).join(", ")}` : ""}. {r.note}</p>
      {r.subjectTest && <div className="mt-3 text-sm"><table className="w-full"><thead className="text-left text-xs text-muted"><tr><th className="py-1 font-normal">Subject test</th><th className="text-right font-normal">Delivered</th><th className="text-right font-normal">Clicked</th></tr></thead><tbody>{r.subjectTest.arms.map((a) => <tr key={a.variant} className="border-t border-line"><td className="py-1.5">{a.variant}: {a.subject}</td><td className="text-right">{a.delivered}</td><td className="text-right">{a.clicked}</td></tr>)}</tbody></table><p className="mt-1 text-muted">{r.subjectTest.verdict}</p></div>}
      <CampaignControls id={r.campaign.id} status={r.campaign.status} /></Card>) : <Card><Empty title="No campaigns yet" /></Card>}</div>
  </div>;
}

async function SequencesTab({ wsId, templates }: { wsId: string; templates: { id: string; channel: string; name: string }[] }) {
  const seqs = await q<{ id: string; channel: string; name: string; trigger: string; trigger_value: string | null; status: string; steps: number; active: number; done: number }>(
    `SELECT s.id, s.channel, s.name, s.trigger, s.trigger_value, s.status, (SELECT count(*)::int FROM message_sequence_steps st WHERE st.sequence_id=s.id) steps,
       (SELECT count(*)::int FROM message_enrollments e WHERE e.sequence_id=s.id AND e.status='active') active, (SELECT count(*)::int FROM message_enrollments e WHERE e.sequence_id=s.id AND e.status='completed') done
     FROM message_sequences s WHERE s.workspace_id=$1 ORDER BY s.created_at DESC`, [wsId]);
  return <div className="grid gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
    <Card><CardTitle title="New sequence" subtitle="Starts on sign-up, a tag, becoming a customer, or inactivity. Every step re-checks consent." /><NewSequence templates={templates} /></Card>
    <Card>{seqs.length ? <ul className="space-y-2">{seqs.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-[12px] border border-line p-3 text-sm"><b>{s.name}</b><Badge>{s.channel}</Badge><Badge tone={ST[s.status]}>{s.status}</Badge>
      <span className="text-xs text-muted">on {s.trigger.replace("_", " ")}{s.trigger_value ? ` "${s.trigger_value}"` : ""} · {s.steps} step(s) · {s.active} in progress · {s.done} completed</span><SequenceToggle id={s.id} status={s.status} /></li>)}</ul> : <Empty title="No sequences yet" />}</Card>
  </div>;
}

async function InboxTab({ wsId, tz, selected, manage }: { wsId: string; tz: string; selected?: string; manage: boolean }) {
  const threads = await listThreads(wsId);
  const sel = selected && threads.find((t) => t.id === selected);
  const people = await q<{ id: string; email: string }>(`SELECT u.id, u.email FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 AND m.role<>'viewer' ORDER BY u.email`, [wsId]);
  const msgs = sel ? await threadMessages(wsId, sel.id) : [], heard = msgs.at(-1);
  const draft = sel && heard?.direction === "in" && heard.transcript ? await voiceDraft(wsId, sel.name, heard.transcript, heard.transcript_clear === true) : null;
  const work = sel ? await preparedWork(wsId, sel.id) : [], step = work[0], answer = step?.kind === "reply" ? step.text : null;
  return <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
    <Card className="!p-2">{threads.length ? <ul>{threads.map((t) => <li key={t.id}><Link href={`/messaging?tab=inbox&t=${t.id}`} className={`block rounded-[10px] p-2.5 text-sm hover:bg-white/[.04] ${t.id === selected ? "bg-white/[.06]" : ""}`}>
      <span className="flex items-center gap-2"><b className="min-w-0 flex-1 truncate">{t.name ?? t.email ?? t.phone}</b><Badge>{t.channel}</Badge><Badge tone={ST[t.status]}>{t.status}</Badge></span>
      <span className="mt-0.5 block truncate text-xs text-muted">{t.assigned_to === "agent:support" ? "" : `${t.assigned_to === "owner" ? "Owner" : t.person ?? "Former team member"} · `}{t.last}</span>{t.waiting_since && t.status !== "closed" && <span className="mt-0.5 block text-xs text-warn">Waiting since {fmtDate(t.waiting_since, tz)}</span>}</Link></li>)}</ul> : <Empty title="No conversations yet">Inbound email and WhatsApp messages appear here. In simulation, use the Simulator tab.</Empty>}</Card>
    {sel ? <Card>
      <CardTitle title={sel.name ?? sel.email ?? sel.phone ?? "Conversation"} subtitle={`${sel.channel} · assigned to ${sel.assigned_to === "owner" ? "the owner" : sel.assigned_to === "agent:support" ? "the Support agent" : sel.person ?? "a former team member"}${sel.handover_reason ? ` · handover: ${sel.handover_reason}` : ""}`} />
      <ul className="space-y-2">{msgs.map((m, k) => <li key={k} className={`max-w-[85%] rounded-[14px] px-3 py-2 text-sm ${m.direction === "in" ? "bg-white/[.05]" : "ml-auto bg-ember/15"}`}>{m.photo && <img src={`/api/messaging/media/${m.id}?ws=${wsId}`} alt={`Photo of ${m.body}`} loading="lazy" className="mb-2 max-h-80 rounded-lg" />}{m.media_kind && m.media_state === "ready" && (m.media_kind === "image" ? <img src={`/api/messaging/media/${m.id}?ws=${wsId}`} alt="Picture from the customer" className="mb-2 max-h-80 rounded-lg" /> : <audio controls preload="none" className="mb-2 w-full" src={`/api/messaging/media/${m.id}?ws=${wsId}`} />)}{m.media_kind && m.media_state !== "ready" && <p className="text-warn">{m.media_state === "waiting" ? "Fetching the file…" : "The file could not be fetched. Open WhatsApp to see it."}</p>}{m.transcript_state === "ready" ? <><p className="whitespace-pre-wrap break-words">{m.transcript_parts?.map((p, k) => (p.u ? <mark key={k} className="rounded bg-warn/20 px-0.5 text-inherit underline decoration-warn decoration-dotted underline-offset-4">{p.t}</mark> : p.t))}</p><p className="mt-1 text-xs text-muted">{m.transcript_note ?? (m.transcript_clear ? "Written out from the voice note." : "Written out from the voice note. Marked words may be wrong, so listen to them.")}</p></> : <p className="whitespace-pre-wrap break-words">{m.body}</p>}{m.transcript_state === "failed" && <p className="text-xs text-muted">Not written out. {m.transcript_note}</p>}<p className="mt-1 text-[11px] text-muted">{m.direction === "in" ? "Customer" : m.auto ? "Automatic answer" : m.author} · {fmtDate(m.at, tz)}{m.simulated ? " · SIMULATED" : ""}{m.status ? ` · ${({ queued: "waiting to be sent", sending: "being sent", blocked: "not sent", skipped: "not sent", failed: "not sent", unclear: "may not have arrived" } as Record<string, string>)[m.status] ?? m.status}` : ""}{m.reason && ["blocked", "skipped", "failed", "unclear"].includes(m.status ?? "") ? `: ${m.reason}` : ""}</p></li>)}</ul>
      {step && !answer && <section className="mt-4 border-t border-line pt-2"><h2 className="font-semibold">Ready for your yes</h2><Prepared key={step.id} work={[step]} manage={manage} /></section>}
      {sel.channel === "whatsapp" && (!sel.last_inbound_at || Date.now() - sel.last_inbound_at.getTime() > 24 * 3600_000) ? <p className="mt-3 text-sm text-warn">The 24-hour WhatsApp reply window is closed: only an approved template can be sent.</p> : <ReplyBox key={sel.id} id={sel.id} ready={sel.waiting_since && (answer || !step) ? answer ?? draft ?? holdingReply(sel.name) : null} replies={await listReplies(wsId)} name={sel.name} />}
      <ThreadActions id={sel.id} contactId={sel.contact_id} assigned={sel.assigned_to} people={people} />
    </Card> : <Card className="hidden xl:block"><Empty title="Choose a conversation" /></Card>}
  </div>;
}

async function CareTab({ wsId, tz, manage, owner }: { wsId: string; tz: string; manage: boolean; owner: boolean }) {
  const [s, c, rules, today, providers] = await Promise.all([inboxSettings(wsId), costSummary(wsId, tz), autoRules(wsId), autoSummary(wsId, tz), voiceProviders(wsId)]), money = (n: number | null) => (n === null ? "Not known yet" : `${c.currency} ${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`), rate = (r: string | null) => (r === null ? "" : String(Number(r)));
  return <div className="grid gap-10"><section><h2 className="text-lg font-semibold">WhatsApp costs this month</h2><p className="text-sm text-muted">Estimated from the prices you entered. Meta&apos;s bill is the exact amount.{c.unpriced ? ` ${c.unpriced} messages have no price yet.` : ""}</p>
    <dl className="mt-4 grid grid-cols-2 gap-6 sm:grid-cols-4">{[["Total", `${money(c.cost)}${c.limit ? ` of ${c.limit.toLocaleString("en-NG")}` : ""}`], ["Messages sent", String(c.messages)], ["Per customer", money(c.perChat)], ["Per sale", money(c.perSale)]].map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}</dl></section>
    <CareSettings manage={manage} s={{ waitMinutes: s.wait_minutes, openDays: s.open_days, opens: s.opens.slice(0, 5), closes: s.closes.slice(0, 5), followUpOn: s.follow_up_on, followUpText: s.follow_up_text, rateMarketing: rate(s.rate_marketing), rateUtility: rate(s.rate_utility), rateService: rate(s.rate_service), monthlyLimit: rate(s.monthly_limit), currency: s.rate_currency }} />
    <QuickReplies manage={manage} replies={await listReplies(wsId)} />
    <AutoReplies owner={owner} dailyLimit={s.auto_daily_limit} today={today} missed={today.missed} rules={rules.map((r) => ({ kind: r.kind, enabled: r.enabled, answer: r.fact ?? "" }))} />
    <VoiceNotes owner={owner} providers={providers} s={{ on: s.voice_on, providerId: s.voice_provider_id ?? "", model: s.voice_model ?? "", price: rate(s.voice_price_per_minute) }} /></div>;
}

async function TicketsTab({ wsId, tz }: { wsId: string; tz: string }) {
  const tickets = await listTickets(wsId);
  return <Card>{tickets.length ? <ul className="divide-y divide-line">{tickets.map((t) => <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-sm"><Badge tone={t.priority === "urgent" ? "bad" : t.priority === "high" ? "warn" : "muted"}>{t.priority}</Badge><b className="min-w-0 flex-1 truncate">{t.subject}</b><Badge tone={ST[t.status]}>{t.status}</Badge>
    <span className="text-xs text-muted">{t.name ?? t.email ?? t.phone} · {t.assignee === "owner" ? "you" : "Support"} · {fmtDate(t.updated_at, tz)}</span><TicketActions id={t.id} status={t.status} /></li>)}</ul> : <Empty title="No tickets">Tickets are opened from a conversation, or by Support.</Empty>}</Card>;
}

async function SimulatorTab({ wsId, tz }: { wsId: string; tz: string }) {
  const out = await q<{ id: string; channel: string; address: string; subject: string | null; body: string; status: string; reason: string | null; token: string; links: string[]; purpose: string; sent_at: Date | null; queued_at: Date }>(
    `SELECT id, channel, address, subject, body, status, reason, token, links, purpose, sent_at, queued_at FROM outbound_messages WHERE workspace_id=$1 AND simulated AND seller_id IS NULL AND staff_id IS NULL ORDER BY queued_at DESC LIMIT 40`, [wsId]);
  return <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
    <Card><CardTitle title="Simulate a customer message" subtitle="Stands in for someone writing to you. Type STOP on WhatsApp to test opt-out." /><SimulateInbound /><NewTicket /></Card>
    <Card><CardTitle title="Simulated outbox" subtitle="What recipients would have received. Links and unsubscribe here are real tracked actions." />
      {out.length ? <ul className="space-y-3">{out.map((m) => <li key={m.id} className="rounded-[12px] border border-line p-3 text-sm"><p className="flex flex-wrap items-center gap-2"><Badge>{m.channel}</Badge><Badge tone={m.status === "delivered" ? "ok" : ["bounced", "complained", "failed", "blocked"].includes(m.status) ? "bad" : "info"}>{m.status}</Badge><span className="text-xs text-muted">to {m.address} · {fmtDate(m.sent_at ?? m.queued_at, tz)}</span></p>
        {m.reason && <p className="text-xs text-muted">{m.reason}</p>}{m.subject && <p className="mt-1 font-semibold">{m.subject}</p>}<p className="mt-1 whitespace-pre-wrap break-words text-muted">{m.body.slice(0, 600)}</p>
        <p className="mt-1 flex flex-wrap gap-3 text-xs">{m.links.map((_, i) => <a key={i} className="text-ember underline" href={`/m/${m.token}/${i}`} target="_blank" rel="noreferrer">Open link {i + 1}</a>)}{m.purpose === "marketing" && <a className="text-ember underline" href={`/u/${m.token}`} target="_blank" rel="noreferrer">Unsubscribe page</a>}</p></li>)}</ul> : <Empty title="Nothing sent yet" />}
    </Card>
  </div>;
}
