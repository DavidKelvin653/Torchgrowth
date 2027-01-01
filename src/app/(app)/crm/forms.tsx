"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { MonthDay } from "@/components/month-day";
import { monthDayText } from "@/lib/month-day";
import { Kept, useDraft } from "@/components/drafts";

export function AddContact() {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const { value: f, set: setF, clear, reset, kept } = useDraft("customer", { name: "", email: "", phone: "", company: "", birthday: "", lifecycle: "lead", emailConsent: false, waConsent: false, evidence: "" });
  const consent = f.emailConsent || f.waConsent;
  return (
    <Form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      const consents = [...(f.emailConsent ? [{ channel: "email", purpose: "marketing", status: "granted", source: "owner entry", evidence: f.evidence }] : []), ...(f.waConsent ? [{ channel: "whatsapp", purpose: "marketing", status: "granted", source: "owner entry", evidence: f.evidence }] : [])];
      const r = await api<{ id: string }>("/api/crm/contacts", { body: { contact: { name: f.name || null, email: f.email || null, phone: f.phone || null, company: f.company || null, lifecycle: f.lifecycle, ...(f.birthday ? { birthday: f.birthday } : {}) }, consents } });
      clear(); router.push(`/crm?c=${r.id}`);
    }, { refresh: false }); }}>
      <Kept show={kept} again={reset} />
      <label className="label">Name<input className="input" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
        <label className="label">Email<input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="label">Phone (+country)<input className="input" inputMode="tel" placeholder="+234…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/[^\d+]/g, "") })} /></label>
      </div>
      <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
        <label className="label">Company<input className="input" maxLength={120} value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></label>
        <label className="label">Stage<select className="input" value={f.lifecycle} onChange={(e) => setF({ ...f, lifecycle: e.target.value })}><option value="subscriber">Subscriber</option><option value="lead">Lead</option><option value="customer">Customer</option><option value="churned">Churned</option></select></label>
      </div>
      <MonthDay label="Birthday (optional)" value={f.birthday || null} onChange={(v) => setF({ ...f, birthday: v ?? "" })} />
      <fieldset className="text-sm"><legend className="label">Marketing consent (only if given)</legend>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-[#FF6A27]" disabled={!f.email} checked={f.emailConsent} onChange={(e) => setF({ ...f, emailConsent: e.target.checked })} />Email</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-[#FF6A27]" disabled={!f.phone} checked={f.waConsent} onChange={(e) => setF({ ...f, waConsent: e.target.checked })} />WhatsApp</label></fieldset>
      {consent && <label className="label">How and when did they agree?<input className="input" required minLength={5} value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} placeholder="Signed the newsletter sheet at the 3 Dec workshop" /></label>}
      <Button variant="primary" className="w-full" disabled={busy || (!f.email && !f.phone)}>Add contact</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function ImportSignups() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [msg, setMsg] = useState<string | null>(null);
  return <div><Button disabled={busy} onClick={() => run(async () => { const r = await api<{ scanned: number; created: number }>("/api/crm/import", { body: {} }); setMsg(`${r.scanned} sign-up(s) checked, ${r.created} new contact(s).`); })}>Import launch sign-ups</Button>{msg && <p role="status" className="mt-2 text-sm text-ok">{msg}</p>}<ErrorText error={error} /></div>;
}

export function ConsentForm({ id, hasEmail, hasPhone }: { id: string; hasEmail: boolean; hasPhone: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ channel: hasEmail ? "email" : "whatsapp", purpose: "marketing", status: "granted", evidence: "" });
  if (!hasEmail && !hasPhone) return null;
  return (
    <details className="mt-2 text-sm"><summary className="cursor-pointer text-ember">Record consent change</summary>
      <Form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/api/crm/contacts/${id}`, { body: { action: "consent", consent: { ...f, source: "owner entry" } } })); }}>
        <div className="grid grid-cols-3 gap-1.5">
          <select className="input !text-sm" aria-label="Channel" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{hasEmail && <option value="email">Email</option>}{hasPhone && <option value="whatsapp">WhatsApp</option>}</select>
          <select className="input !text-sm" aria-label="Purpose" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}><option value="marketing">Marketing</option><option value="service">Service</option></select>
          <select className="input !text-sm" aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="granted">Granted</option><option value="withdrawn">Withdrawn</option></select>
        </div>
        <input className="input" required minLength={5} aria-label="Evidence" placeholder="Evidence: how, when, where" value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} />
        <Button size="sm" disabled={busy}>Save</Button><ErrorText error={error} />
      </Form></details>
  );
}

export function BirthdayForm({ id, value }: { id: string; value: string | null }) {
  const api = useApi(), { run, busy, error } = useAction(), [v, setV] = useState(value), save = (birthday: string | null) => run(() => api(`/api/crm/contacts/${id}`, { body: { action: "birthday", birthday } }));
  return <details className="mt-3 text-sm"><summary className="cursor-pointer py-1">Birthday: {value ? monthDayText(value) : <span className="text-ember">add it</span>}</summary>
    <Form className="mt-2 max-w-xs space-y-2" onSubmit={(e) => { e.preventDefault(); void save(v); }}><MonthDay label="Birthday" value={value} onChange={setV} /><div className="flex gap-2"><Button size="sm" disabled={busy || !v}>Save birthday</Button>{value && <Button type="button" size="sm" disabled={busy} onClick={() => void save(null)}>Remove</Button>}</div><ErrorText error={error} /></Form></details>;
}

export function NoteForm({ id }: { id: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [note, setNote] = useState("");
  return <Form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/api/crm/contacts/${id}`, { body: { action: "note", note } }); setNote(""); }); }}>
    <input className="input min-w-0 flex-1" maxLength={500} aria-label="Note" placeholder="Add a note (no sensitive personal data)" value={note} onChange={(e) => setNote(e.target.value)} />
    <Button size="sm" disabled={busy || !note.trim()}>Add</Button><ErrorText error={error} /></Form>;
}

export function DealForm({ contactId }: { contactId: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ title: "", value: "", currency: "NGN" });
  return <Form className="mt-2 flex flex-wrap gap-1.5 text-sm" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/crm/deals", { body: { contactId, title: f.title, value: f.value ? Number(f.value) : null, currency: f.value ? f.currency : null } }); setF({ ...f, title: "", value: "" }); }); }}>
    <input className="input min-w-0 flex-1" aria-label="Deal title" placeholder="New deal title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
    <input className="input !w-24" aria-label="Value" inputMode="decimal" placeholder="Value" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
    <input className="input !w-20" aria-label="Currency" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} />
    <Button size="sm" disabled={busy || !f.title.trim()}>Open deal</Button><ErrorText error={error} /></Form>;
}

const NEXT: Record<string, string[]> = { new: ["qualified", "lost"], qualified: ["proposal", "lost"], proposal: ["negotiation", "won", "lost"], negotiation: ["won", "lost"] };
export function MoveDeal({ id, stage }: { id: string; stage: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <div className="mt-1.5 flex flex-wrap gap-1">{(NEXT[stage] ?? []).map((s) => <Button key={s} size="sm" variant={s === "won" ? "primary" : "secondary"} className="!min-h-8 !px-2 !text-xs" disabled={busy} onClick={() => run(() => api(`/api/crm/deals/${id}`, { body: { stage: s } }))}>→ {s}</Button>)}</div>;
}

export function ContactActions({ id }: { id: string }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  return <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
    <a className="inline-flex min-h-9 items-center text-sm text-ember underline" href={`/api/crm/contacts/${id}`}>Export this person's data</a>
    <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm("Erase this contact and their history? Unsubscribes stay on the suppression list so they are never messaged again.")) void run(async () => { await api(`/api/crm/contacts/${id}`, { method: "DELETE" }); router.push("/crm"); }, { refresh: false }); }}>Erase contact</Button>
    <ErrorText error={error} /></div>;
}

export function SegmentBuilder() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ name: "", lifecycle: [] as string[], tags: "", minScore: "", consent: "", activeWithinDays: "", inactiveForDays: "", notBoughtForDays: "", birthday: false });
  const [preview, setPreview] = useState<{ count: number; sample: { id: string; name: string | null; email: string | null }[] } | null>(null);
  const rules = () => ({ ...(f.lifecycle.length ? { lifecycle: f.lifecycle } : {}), ...(f.tags.trim() ? { tagsAny: f.tags.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean) } : {}), ...(f.minScore ? { minScore: Number(f.minScore) } : {}),
    ...(f.consent ? { consent: { channel: f.consent.split(":")[0], purpose: f.consent.split(":")[1] } } : {}), ...(f.activeWithinDays ? { activeWithinDays: Number(f.activeWithinDays) } : {}), ...(f.inactiveForDays ? { inactiveForDays: Number(f.inactiveForDays) } : {}), ...(f.notBoughtForDays ? { notBoughtForDays: Number(f.notBoughtForDays) } : {}), ...(f.birthday ? { birthdayOn: "today" } : {}) });
  return (
    <div className="space-y-2.5 text-sm">
      <fieldset><legend className="label">Stages</legend><div className="flex flex-wrap gap-2">{["subscriber", "lead", "customer", "churned"].map((l) => <label key={l} className={`chip ${f.lifecycle.includes(l) ? "chip-on" : ""}`}><input type="checkbox" className="sr-only" checked={f.lifecycle.includes(l)} onChange={() => setF({ ...f, lifecycle: f.lifecycle.includes(l) ? f.lifecycle.filter((x) => x !== l) : [...f.lifecycle, l] })} />{l}</label>)}</div></fieldset>
      <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
        <label className="label">Tags (any, comma-separated)<input className="input" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></label>
        <label className="label">Minimum score<input className="input" type="number" value={f.minScore} onChange={(e) => setF({ ...f, minScore: e.target.value })} /></label>
        <label className="label">Consent required<select className="input" value={f.consent} onChange={(e) => setF({ ...f, consent: e.target.value })}><option value="">No rule</option><option value="email:marketing">Email marketing</option><option value="whatsapp:marketing">WhatsApp marketing</option><option value="email:service">Email service</option><option value="whatsapp:service">WhatsApp service</option></select></label>
        <label className="label">Active within (days)<input className="input" type="number" min={1} value={f.activeWithinDays} onChange={(e) => setF({ ...f, activeWithinDays: e.target.value })} /></label>
        <label className="label">Inactive for (days)<input className="input" type="number" min={1} value={f.inactiveForDays} onChange={(e) => setF({ ...f, inactiveForDays: e.target.value })} /></label>
        <label className="label">Bought before, not for (days)<input className="input" type="number" min={1} max={730} value={f.notBoughtForDays} onChange={(e) => setF({ ...f, notBoughtForDays: e.target.value })} /></label>
        <label className="label">Name (to save)<input className="input" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      </div>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.checked })} />Birthday today</label>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => run(async () => setPreview(await api("/api/crm/segments", { body: { action: "preview", rules: rules() } })), { refresh: false })}>Preview</Button>
        <Button variant="primary" disabled={busy || !f.name.trim()} onClick={() => run(() => api("/api/crm/segments", { body: { action: "save", name: f.name, rules: rules() } }))}>Save segment</Button>
      </div>
      {preview && <p role="status">{preview.count} contact(s). {preview.sample.map((s) => s.name ?? s.email).join(", ")}</p>}
      <ErrorText error={error} />
    </div>
  );
}
