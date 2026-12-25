"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { useDraft } from "@/components/drafts";

function useOp() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const op = <T,>(name: string, body: Record<string, unknown>, opts?: { refresh?: boolean }) => run(() => api<T>("/api/messaging", { body: { op: name, ...body } }), opts);
  return { op, busy, error, api, run };
}

type Cur = { provider: string; displayName: string; fromEmail: string | null; replyTo: string | null; postalAddress: string | null; phoneDisplay: string | null; phoneNumberId: string | null; wabaId: string | null; dailyLimit: number; weeklyMarketingCap: number } | null;
export function ChannelSetup({ channel, current }: { channel: "email" | "whatsapp"; current: Cur }) {
  const { op, busy, error } = useOp();
  const [f, setF] = useState({ provider: current?.provider ?? "simulated", displayName: current?.displayName ?? "", fromEmail: current?.fromEmail ?? "", replyTo: current?.replyTo ?? "", postalAddress: current?.postalAddress ?? "", phoneDisplay: current?.phoneDisplay ?? "", phoneNumberId: current?.phoneNumberId ?? "", wabaId: current?.wabaId ?? "", apiKey: "", webhookSecret: "", dailyLimit: current?.dailyLimit ?? 500, weeklyMarketingCap: current?.weeklyMarketingCap ?? 3 });
  const live = f.provider !== "simulated";
  return (
    <Form className="space-y-2.5 text-sm" onSubmit={(e) => { e.preventDefault(); void op("channel.setup", { channel_input: { channel, provider: f.provider, displayName: f.displayName, dailyLimit: Number(f.dailyLimit), weeklyMarketingCap: Number(f.weeklyMarketingCap),
      ...(channel === "email" ? { fromEmail: f.fromEmail, replyTo: f.replyTo || null, postalAddress: f.postalAddress } : { phoneDisplay: f.phoneDisplay, ...(live ? { phoneNumberId: f.phoneNumberId, wabaId: f.wabaId } : {}) }),
      ...(f.apiKey ? { apiKey: f.apiKey } : {}), ...(f.webhookSecret ? { webhookSecret: f.webhookSecret } : {}) } }); }}>
      <label className="label">Provider<select className="input" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}>
        <option value="simulated">Simulator (no cost, nothing is sent)</option>
        {channel === "email" ? <><option value="resend">Resend (live, locked until authorized)</option><option value="postmark">Postmark (live, locked until authorized)</option></> : <option value="meta_cloud">WhatsApp Cloud API by Meta (live, locked until authorized)</option>}</select></label>
      <label className="label">{channel === "email" ? "Sender name" : "Business display name"}<input className="input" required maxLength={80} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
      {channel === "email" ? <>
        <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0"><label className="label">From address<input className="input" type="email" required value={f.fromEmail} onChange={(e) => setF({ ...f, fromEmail: e.target.value })} placeholder="hello@yourbrand.com" /></label>
          <label className="label">Reply-to (optional)<input className="input" type="email" value={f.replyTo} onChange={(e) => setF({ ...f, replyTo: e.target.value })} /></label></div>
        <label className="label">Postal address (shown in every marketing email)<input className="input" required minLength={8} value={f.postalAddress} onChange={(e) => setF({ ...f, postalAddress: e.target.value })} /></label>
      </> : <>
        <label className="label">Business phone number<input className="input" required value={f.phoneDisplay} onChange={(e) => setF({ ...f, phoneDisplay: e.target.value.replace(/[^\d+]/g, "") })} placeholder="+234…" /></label>
        {live && <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0"><label className="label">Phone number ID<input className="input" value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} /></label><label className="label">WhatsApp Business Account ID<input className="input" value={f.wabaId} onChange={(e) => setF({ ...f, wabaId: e.target.value })} /></label></div>}
      </>}
      {live && <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0"><label className="label">{channel === "email" ? "API key" : "Access token"} (encrypted)<input className="input" type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} /></label>
        <label className="label">Webhook secret{channel === "whatsapp" ? " (app secret)" : ""}<input className="input" type="password" autoComplete="off" value={f.webhookSecret} onChange={(e) => setF({ ...f, webhookSecret: e.target.value })} /></label></div>}
      <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0"><label className="label">Daily sending limit<input className="input" type="number" min={1} max={100000} value={f.dailyLimit} onChange={(e) => setF({ ...f, dailyLimit: Number(e.target.value) })} /></label>
        <label className="label">Marketing messages per person per week<input className="input" type="number" min={1} max={14} value={f.weeklyMarketingCap} onChange={(e) => setF({ ...f, weeklyMarketingCap: Number(e.target.value) })} /></label></div>
      <Button variant="primary" disabled={busy}>{current ? "Save settings" : "Set up"}</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function ChannelActions({ channel, status, simulated, verified, liveEnabled, liveAuthorized }: { channel: string; status: string; simulated: boolean; verified: boolean; liveEnabled: boolean; liveAuthorized: boolean }) {
  const { op, busy, error } = useOp();
  const act = (action: string) => op("channel.action", { channel, action });
  return <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
    {channel === "email" && !verified && <Button size="sm" disabled={busy} onClick={() => act("verify")}>{simulated ? "Verify domain (simulated)" : "Domain verified at provider?"}</Button>}
    {status !== "ready" && <Button size="sm" variant="primary" disabled={busy} onClick={() => act("ready")}>Mark ready</Button>}
    {status === "ready" && <Button size="sm" disabled={busy} onClick={() => act("pause")}>Pause channel</Button>}
    {!simulated && !liveAuthorized && <Button size="sm" disabled={busy || !liveEnabled} title={liveEnabled ? undefined : "Live sending is disabled on this server"} onClick={() => { if (confirm("Authorize LIVE sending on this channel? Real messages will be delivered and the provider may charge you.")) void act("authorize_live"); }}>Authorize live sending</Button>}
    <ErrorText error={error} /></div>;
}

export function TemplateForm() {
  const { op, busy, error } = useOp();
  const [f, setF] = useState({ channel: "email", name: "", category: "marketing", language: "en", subject: "", body: "" });
  return (
    <Form className="space-y-2.5 text-sm" onSubmit={(e) => { e.preventDefault(); void op("template.save", { template: { ...f, subject: f.channel === "email" ? f.subject : undefined } }); }}>
      <div className="grid grid-cols-3 gap-2 [&>*]:min-w-0">
        <label className="label">Channel<select className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></label>
        <label className="label">Category<select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="marketing">Marketing</option><option value="utility">Utility / service</option></select></label>
        <label className="label">Language<input className="input" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} /></label>
      </div>
      <label className="label">Name (lowercase_with_underscores)<input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase() })} /></label>
      {f.channel === "email" && <label className="label">Subject<input className="input" required maxLength={150} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></label>}
      <label className="label">Body<textarea className="input !min-h-[140px]" required maxLength={f.channel === "email" ? 10000 : 1024} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder={"Hi {{first_name|there}},\n…"} /></label>
      <Button variant="primary" disabled={busy}>Save draft</Button><ErrorText error={error} />
    </Form>
  );
}

export function ReviewTemplate({ id, channel, live }: { id: string; channel: string; live: boolean }) {
  const { op, busy, error } = useOp();
  return <div className="mt-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => op("template.review", { id })}>{channel === "email" ? "Approve template" : live ? "Submit to Meta" : "Submit for review (simulated)"}</Button><ErrorText error={error} /></div>;
}

export function NewCampaign({ templates, segments }: { templates: { id: string; channel: string; name: string }[]; segments: { id: string; name: string }[] }) {
  const { op, busy, error } = useOp();
  const [f, setF] = useState({ name: "", templateId: templates[0]!.id, segmentId: "", subjectB: "" });
  const t = templates.find((x) => x.id === f.templateId)!;
  return <Form className="space-y-2.5 text-sm" onSubmit={(e) => { e.preventDefault(); void op("campaign.create", { campaign: { channel: t.channel, name: f.name, templateId: f.templateId, segmentId: f.segmentId || null, subjectB: t.channel === "email" && f.subjectB.trim() ? f.subjectB.trim() : null } }); }}>
    <label className="label">Name<input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
    <label className="label">Approved template<select className="input" value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })}>{templates.map((x) => <option key={x.id} value={x.id}>{x.channel}: {x.name}</option>)}</select></label>
    <label className="label">Segment<select className="input" value={f.segmentId} onChange={(e) => setF({ ...f, segmentId: e.target.value })}><option value="">Everyone with consent</option>{segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    {t.channel === "email" && <label className="label">Test a second subject (optional)<input className="input" maxLength={150} placeholder="Half the audience gets this subject" value={f.subjectB} onChange={(e) => setF({ ...f, subjectB: e.target.value })} /></label>}
    <Button variant="primary" disabled={busy}>Create draft</Button><ErrorText error={error} /></Form>;
}

export function CampaignControls({ id, status }: { id: string; status: string }) {
  const { op, busy, error, api, run } = useOp();
  const [aud, setAud] = useState<{ eligible: number; excludedNoConsentOrSuppressed: number } | null>(null);
  const [at, setAt] = useState("");
  return <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
    {["draft", "paused"].includes(status) && <>
      <Button size="sm" disabled={busy} onClick={() => run(async () => setAud(await api("/api/messaging", { body: { op: "campaign.preview", id } })), { refresh: false })}>Preview audience</Button>
      {aud && <span>{aud.eligible} will receive it · {aud.excludedNoConsentOrSuppressed} excluded (no consent or suppressed)</span>}
      <label className="flex items-center gap-1 text-xs text-muted">Send at<input className="input !h-9 !min-h-9 !w-auto !py-0 text-sm" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => { if (confirm("Approve and schedule this campaign?")) void op("campaign.approve", { id, ...(at ? { at: new Date(at).toISOString() } : {}) }); }}>Approve & schedule</Button>
    </>}
    {["scheduled", "sending"].includes(status) && <Button size="sm" disabled={busy} onClick={() => op("campaign.pause", { id })}>Pause</Button>}
    {!["sent", "cancelled"].includes(status) && <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm("Cancel this campaign? Unsent messages are dropped.")) void op("campaign.cancel", { id }); }}>Cancel</Button>}
    <ErrorText error={error} /></div>;
}

export function NewSequence({ templates }: { templates: { id: string; channel: string; name: string }[] }) {
  const { op, busy, error } = useOp();
  const [f, setF] = useState({ channel: "email", name: "", trigger: "signup", triggerValue: "" });
  const [steps, setSteps] = useState<{ delayHours: number; templateId: string }[]>([]);
  const list = templates.filter((t) => t.channel === f.channel);
  return <Form className="space-y-2.5 text-sm" onSubmit={(e) => { e.preventDefault(); void op("sequence.save", { sequence: { ...f, triggerValue: f.triggerValue || null, steps } }); }}>
    <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
      <label className="label">Channel<select className="input" value={f.channel} onChange={(e) => { setF({ ...f, channel: e.target.value }); setSteps([]); }}><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></label>
      <label className="label">Starts when<select className="input" value={f.trigger} onChange={(e) => setF({ ...f, trigger: e.target.value })}><option value="signup">Someone signs up</option><option value="tag_added">A tag is added</option><option value="became_customer">Someone becomes a customer</option><option value="inactive">Inactive for N days</option><option value="cart_abandoned">A cart is abandoned</option></select></label>
    </div>
    <label className="label">Name<input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
    {["tag_added", "inactive"].includes(f.trigger) && <label className="label">{f.trigger === "tag_added" ? "Tag" : "Days"}<input className="input" required value={f.triggerValue} onChange={(e) => setF({ ...f, triggerValue: e.target.value })} /></label>}
    <fieldset><legend className="label">Steps</legend>{steps.map((s, k) => <div key={k} className="mb-1.5 grid grid-cols-[90px_1fr_auto] gap-1.5">
      <input className="input" type="number" min={0} aria-label={`Delay hours step ${k + 1}`} value={s.delayHours} onChange={(e) => setSteps(steps.map((x, j) => (j === k ? { ...x, delayHours: Number(e.target.value) } : x)))} />
      <select className="input" aria-label={`Template step ${k + 1}`} value={s.templateId} onChange={(e) => setSteps(steps.map((x, j) => (j === k ? { ...x, templateId: e.target.value } : x)))}>{list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
      <Button size="sm" type="button" onClick={() => setSteps(steps.filter((_, j) => j !== k))}>✕</Button></div>)}
      <Button size="sm" type="button" disabled={!list.length || steps.length >= 10} onClick={() => setSteps([...steps, { delayHours: steps.length ? 72 : 0, templateId: list[0]!.id }])}>+ Step (hours after previous)</Button></fieldset>
    <Button variant="primary" disabled={busy || !steps.length}>Save (paused)</Button><ErrorText error={error} /></Form>;
}

export function SequenceToggle({ id, status }: { id: string; status: string }) {
  const { op, busy, error } = useOp();
  return <span className="ml-auto"><Button size="sm" variant={status === "active" ? "secondary" : "primary"} disabled={busy} onClick={() => op("sequence.status", { id, status: status === "active" ? "paused" : "active" })}>{status === "active" ? "Pause" : "Activate"}</Button><ErrorText error={error} /></span>;
}

export function ReplyBox({ id, ready, replies, name }: { id: string; ready: string | null; replies: { id: string; title: string; body: string }[]; name: string | null }) {
  const { op, busy, error } = useOp();
  const { value: body, set: setBody, reset } = useDraft(`chat:${id}`, ""), gap = replies.length > 0 ? /\[[^\]\n]{2,60}\]/.exec(body)?.[0] : undefined, first = name?.trim().split(/\s+/)[0];
  const fill = (t: string) => (first ? t.replace(/\{\{first_name\}\}/g, first) : t.replace(/,? ?\{\{first_name\}\}/g, ""));
  return <Form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (!gap || confirm(`${gap} is not filled in yet. Send it like this?`)) void op("inbox.reply", { id, body }).then((r) => { if (r) reset(); }); }}>
    {ready && <div className="flex basis-full flex-wrap items-center gap-2 rounded-[10px] border border-line p-3 text-sm"><p className="min-w-0 flex-1 basis-60">{ready}</p><Button type="button" size="sm" disabled={busy} onClick={() => void op("inbox.reply", { id, body: ready })}>Send this now</Button><Button type="button" size="sm" onClick={() => setBody(ready)}>Edit first</Button></div>}
    {replies.length > 0 && <label className="basis-full text-sm"><span className="sr-only">Quick replies</span><select className="input" value="" onChange={(e) => { const r = replies.find((x) => x.id === e.target.value); if (r) setBody(body.trim() ? `${body.trimEnd()}\n${fill(r.body)}` : fill(r.body)); }}><option value="">Use a quick reply</option>{replies.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</select></label>}
    <textarea className="input min-w-0 flex-1 !min-h-[64px]" aria-label="Reply" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply" />
    <Button variant="primary" disabled={busy || !body.trim()}>Send</Button><ErrorText error={error} /></Form>;
}

export function ThreadActions({ id, contactId, assigned, people }: { id: string; contactId: string; assigned: string; people: { id: string; email: string }[] }) {
  const { op, busy, error } = useOp();
  return <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
    <Button size="sm" disabled={busy} onClick={() => op("inbox.status", { id, status: "closed" })}>Close</Button>
    <label className="flex items-center gap-2 text-sm">Assigned to<select className="input !min-h-9 !w-auto !py-1" disabled={busy} value={assigned} onChange={(e) => void op("inbox.status", { id, status: "open", assignee: e.target.value })}><option value="owner">Owner</option><option value="agent:support">Support agent</option>{people.map((p) => <option key={p.id} value={`user:${p.id}`}>{p.email}</option>)}</select></label>
    <Button size="sm" disabled={busy} onClick={() => { const s = prompt("Ticket subject"); if (s) void op("ticket.create", { ticket: { contactId, threadId: id, subject: s } }); }}>Open ticket</Button>
    <a className="inline-flex min-h-9 items-center text-sm text-ember underline" href={`/orders/new?t=${id}`}>Make an order</a>
    <a className="inline-flex min-h-9 items-center text-sm text-ember underline" href={`/money/new?c=${contactId}&from=thread:${id}`}>Create invoice</a>
    <a className="inline-flex min-h-9 items-center text-sm text-ember underline" href={`/crm?c=${contactId}`}>Contact</a>
    <ErrorText error={error} /></div>;
}

export function TicketActions({ id, status }: { id: string; status: string }) {
  const { op, busy } = useOp();
  return <span className="flex gap-1">{status !== "resolved" && status !== "closed" && <Button size="sm" disabled={busy} onClick={() => op("ticket.update", { id, update: { status: "resolved" } })}>Resolve</Button>}{status !== "closed" && <Button size="sm" disabled={busy} onClick={() => op("ticket.update", { id, update: { status: "closed" } })}>Close</Button>}</span>;
}

export function SimulateInbound() {
  const { op, busy, error } = useOp();
  const router = useRouter();
  const [f, setF] = useState({ channel: "whatsapp", address: "", name: "", body: "" });
  return <Form className="space-y-2.5 text-sm" onSubmit={(e) => { e.preventDefault(); void op<{ threadId: string }>("simulate.inbound", f, { refresh: false }).then(() => router.push("/messaging?tab=inbox")); }}>
    <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0"><label className="label">Channel<select className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}><option value="whatsapp">WhatsApp</option><option value="email">Email</option></select></label>
      <label className="label">Name<input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label></div>
    <label className="label">{f.channel === "email" ? "Email" : "Phone (+country)"}<input className="input" required value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
    <label className="label">Message<textarea className="input !min-h-[70px]" required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
    <Button disabled={busy}>Receive (simulated)</Button><ErrorText error={error} /></Form>;
}

export function NewTicket() { return <p className="mt-3 text-xs text-muted">Open tickets from a conversation in the Inbox, or ask Support in the Arena.</p>; }
