"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";
import { KIND_KEYS, KINDS, STATUSES, TERM_KEYS, TERMS, TOPICS, type Kind, type Status, type Term, type Topic } from "@/partners/terms";

export function useOp() {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  const op = async <T = unknown,>(body: Record<string, unknown>, then?: (r: T) => void) => run(async () => { const r = await api<T>("/api/partners", { body }); then?.(r); }, { refresh: true });
  return { op, busy, error, router };
}
/** One button for one operation. */
export function Act({ body, children, variant, ask, label }: { body: Record<string, unknown>; children: React.ReactNode; variant?: "primary"; ask?: string; label?: string }) {
  const { op, busy, error } = useOp();
  return <span className="inline-block"><Button size="sm" variant={variant} disabled={busy} aria-label={label} onClick={() => { if (!ask || confirm(ask)) void op(body); }}>{busy ? "Please wait" : children}</Button><ErrorText error={error} /></span>;
}
export function SetUpAgent() {
  const { op, busy, error, router } = useOp();
  return <div><Button variant="primary" disabled={busy} onClick={() => void op<{ planId: string }>({ op: "agent" }, (r) => router.push(`/builder?p=${r.planId}`))}>Look at the Partnership Agent</Button><ErrorText error={error} /></div>;
}
export function StartWork() {
  const { op, busy, error, router } = useOp(), [t, setT] = useState("");
  return <Form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void op<{ id: string }>({ op: "agent.work", wanted: t }, (r) => router.push(`/departments?d=${r.id}`)); }}><label className="label">Which partners do you need?<textarea className="input" rows={2} required minLength={10} maxLength={1500} placeholder="Fabric makers in West Africa who sell small quantities" value={t} onChange={(e) => setT(e.target.value)} /></label>
    <div><Button variant="primary" disabled={busy}>Start looking every week</Button></div><p className="text-sm text-muted">It uses your AI model. Nothing is sent without you.</p><ErrorText error={error} /></Form>;
}
export function AddPartner() {
  const { op, busy, error, router } = useOp(), [x, setX] = useState({ name: "", kind: "manufacturer" as Kind, website: "" });
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void op<{ id: string }>({ op: "add", partner: { name: x.name, kind: x.kind, website: x.website.trim() || null } }, (r) => router.push(`/partners?p=${r.id}`)); }}>
    <label className="label">Name<input className="input" required minLength={2} maxLength={120} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></label>
    <label className="label">Website (optional)<input className="input" inputMode="url" maxLength={300} placeholder="shop.example" value={x.website} onChange={(e) => setX({ ...x, website: e.target.value })} /></label>
    <label className="label">What are they?<select className="input" value={x.kind} onChange={(e) => setX({ ...x, kind: e.target.value as Kind })}>{KIND_KEYS.map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select></label>
    <div><Button disabled={busy}>{busy ? "Reading their website" : "Add partner"}</Button></div><ErrorText error={error} /></Form>;
}
type FactT = { id?: string; topic: Topic; label: string; value: string; source: string; share: "open" | "ask" | "never" };
export function FactForm({ was, onDone, confirm: c }: { was?: FactT; onDone?: () => void; confirm?: boolean }) {
  const { op, busy, error } = useOp(), empty: FactT = { topic: "company", label: "", value: "", source: "", share: "ask" }, [x, setX] = useState<FactT>(was ?? empty);
  const save = () => op({ op: "fact", ...(was?.id ? { id: was.id } : {}), fact: { topic: x.topic, label: x.label, value: x.value, source: x.source, share: x.share } }, () => { if (!was) setX(empty); onDone?.(); });
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <label className="label">About<select className="input" value={x.topic} onChange={(e) => setX({ ...x, topic: e.target.value as Topic })}>{(Object.keys(TOPICS) as Topic[]).map((t) => <option key={t} value={t}>{TOPICS[t]}</option>)}</select></label>
    <label className="label">What it is<input className="input" required minLength={2} maxLength={80} placeholder="Instagram followers" value={x.label} onChange={(e) => setX({ ...x, label: e.target.value })} /></label>
    <label className="label">{x.topic === "document" ? "Link to the document" : "The fact"}<textarea className="input" rows={2} required maxLength={1000} placeholder={x.topic === "document" ? "https://" : "12,400 followers"} value={x.value} onChange={(e) => setX({ ...x, value: e.target.value })} /></label>
    <label className="label">How do you know it?<input className="input" required minLength={2} maxLength={300} placeholder="Instagram, 20 December" value={x.source} onChange={(e) => setX({ ...x, source: e.target.value })} /></label>
    <label className="label">Who may see it?<select className="input" value={x.share} onChange={(e) => setX({ ...x, share: e.target.value as FactT["share"] })}><option value="open">Every partner</option><option value="ask">Only when I say yes</option><option value="never">Nobody outside</option></select></label>
    <div><Button variant={c ? "primary" : undefined} disabled={busy}>{c ? "Yes, this is true" : was ? "Save" : "Add fact"}</Button></div><ErrorText error={error} /></Form>;
}
type Msg = { id: string; kind: string; way: string; subject: string; body: string; version: number; problems: string[]; facts: { id: string; label: string; value: string }[] };
const KIND_TEXT: Record<string, string> = { application: "Application", proposal: "Proposal", reply: "Answer to them", follow_up: "Reminder", renewal: "About the renewal" };
export function MessageForm({ partnerId, was, facts, kinds, onDone }: { partnerId: string; was?: Msg; facts: { id: string; label: string }[]; kinds: string[]; onDone?: () => void }) {
  const { op, busy, error } = useOp(), [x, setX] = useState({ kind: was?.kind ?? kinds[0]!, way: was?.way ?? "email", subject: was?.subject ?? "", body: was?.body ?? "", factIds: was?.facts.map((f) => f.id) ?? ([] as string[]) });
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "draft", id: partnerId, message: x, ...(was ? { messageId: was.id } : {}) }, () => { if (!was) setX({ ...x, subject: "", body: "", factIds: [] }); onDone?.(); }); }}>
    <div className="grid gap-3 sm:grid-cols-2"><label className="label">What is it?<select className="input" value={x.kind} onChange={(e) => setX({ ...x, kind: e.target.value })}>{[...new Set([...(was ? [was.kind] : []), ...kinds])].map((k) => <option key={k} value={k}>{KIND_TEXT[k]}</option>)}</select></label>
      <label className="label">How does it go out?<select className="input" value={x.way} onChange={(e) => setX({ ...x, way: e.target.value })}><option value="email">Torch sends an email</option><option value="form">I fill in their form</option></select></label></div>
    <label className="label">Subject<input className="input" required minLength={2} maxLength={200} value={x.subject} onChange={(e) => setX({ ...x, subject: e.target.value })} /></label>
    <label className="label">Message<textarea className="input" rows={9} required minLength={20} maxLength={5800} value={x.body} onChange={(e) => setX({ ...x, body: e.target.value })} /></label>
    {facts.length > 0 && <fieldset><legend className="label">Facts it uses</legend>{facts.map((f) => <label key={f.id} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 shrink-0" checked={x.factIds.includes(f.id)} onChange={(e) => setX({ ...x, factIds: e.target.checked ? [...x.factIds, f.id] : x.factIds.filter((i) => i !== f.id) })} />{f.label}</label>)}</fieldset>}
    <div><Button disabled={busy}>Save message</Button></div><ErrorText error={error} /></Form>;
}
/** The exact text, whom it goes to and what it tells them. The button approves this and nothing else. */
export function Draft({ m, to, partnerId, partner, facts, kinds, practice, emailReady }: { m: Msg; to: string | null; partnerId: string; partner: string; facts: { id: string; label: string }[]; kinds: string[]; practice: boolean; emailReady: boolean }) {
  const { op, busy, error } = useOp(), [edit, setEdit] = useState(false), form = m.way === "form";
  if (edit) return <div className="card p-4"><MessageForm partnerId={partnerId} was={m} facts={facts} kinds={kinds} onDone={() => setEdit(false)} /><Button className="mt-2" size="sm" onClick={() => setEdit(false)}>Do not change it</Button></div>;
  return <article className="card space-y-3 p-4"><p className="text-sm text-muted">{KIND_TEXT[m.kind]}{form ? " for their own form" : to ? ` to ${to}` : ""}. Not sent.</p><h3 className="font-bold">{m.subject}</h3><p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>
    {m.facts.length > 0 && <p className="text-sm"><b>It tells them:</b> {m.facts.map((f) => `${f.label} (${f.value})`).join(", ")}</p>}
    {m.problems.length > 0 && <div className="rounded-[10px] border border-warn/40 bg-warn/5 p-3 text-sm"><p className="font-semibold">Look at these words first</p><ul className="list-disc pl-5">{m.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
    {!form && !to && <p className="text-sm text-warn">There is no email address yet. Add one under “Change this partner”.</p>}{!form && to && !emailReady && <p className="text-sm text-warn">Set up email in Messages before you send.</p>}
    <div className="flex flex-wrap gap-2">
      {m.problems.length > 0 ? <Button size="sm" disabled={busy} onClick={() => void op({ op: "wording", messageId: m.id, version: m.version })}>I checked, all of it is true</Button>
        : form ? <><Button size="sm" onClick={() => void navigator.clipboard?.writeText(`${m.subject}\n\n${m.body}`)}>Copy the text</Button><Button size="sm" variant="primary" disabled={busy} onClick={() => { if (confirm(`Did you send this to ${partner}?`)) void op({ op: "by_hand", messageId: m.id, version: m.version }); }}>I sent it</Button></>
        : to && emailReady && <Button size="sm" variant="primary" disabled={busy} onClick={() => void op({ op: "send", message: { messageId: m.id, version: m.version, to, subject: m.subject, body: m.body, shares: m.facts.map((f) => f.label) } })}>{practice ? "Send (practice only)" : "Send this email"}</Button>}
      <Button size="sm" disabled={busy} onClick={() => setEdit(true)}>Change it</Button><Button size="sm" disabled={busy} onClick={() => void op({ op: "drop", messageId: m.id })}>Drop it</Button></div><ErrorText error={error} /></article>;
}
export function ReplyForm({ id }: { id: string }) {
  const { op, busy, error } = useOp(), [t, setT] = useState("");
  return <Form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void op({ op: "reply", id, text: t }, () => setT("")); }}><label className="label">Paste what they wrote<textarea className="input" rows={4} required maxLength={3900} value={t} onChange={(e) => setT(e.target.value)} /></label><div><Button size="sm" disabled={busy}>Save their answer</Button></div><ErrorText error={error} /></Form>;
}
export function StatusForm({ id, status }: { id: string; status: Status }) {
  const { op, busy, error } = useOp(), can = (["submitted", "approved", "operational", "rejected", "ended"] as const).filter((s) => s !== status), [s, setS] = useState<Status>(can.find((x) => x === (status === "approved" ? "operational" : "approved")) ?? can[0]!), [b, setB] = useState("");
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "status", id, status: s, basis: b }, () => setB("")); }}><label className="label">What happened?<select className="input" value={s} onChange={(e) => setS(e.target.value as Status)}>{can.map((x) => <option key={x} value={x}>{STATUSES[x]}</option>)}</select></label>
    <label className="label">How do you know?<input className="input" required minLength={5} maxLength={500} placeholder="Their email of today" value={b} onChange={(e) => setB(e.target.value)} /></label><div><Button size="sm" disabled={busy}>Save</Button></div><ErrorText error={error} /></Form>;
}
export function TermForm({ id }: { id: string }) {
  const { op, busy, error } = useOp(), [x, setX] = useState<{ term: Term; answer: string; detail: string }>({ term: "commission", answer: "stated", detail: "" });
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "term", id, term: x }, () => setX({ ...x, detail: "" })); }}><label className="label">Question<select className="input" value={x.term} onChange={(e) => setX({ ...x, term: e.target.value as Term })}>{TERM_KEYS.map((t) => <option key={t} value={t}>{TERMS[t].title}</option>)}</select></label>
    <label className="label">Answer<select className="input" value={x.answer} onChange={(e) => setX({ ...x, answer: e.target.value })}><option value="stated">As written below</option><option value="yes">Yes</option><option value="limited">Yes, with limits</option><option value="no">No</option></select></label>
    <label className="label">In a few words<input className="input" required maxLength={500} placeholder="10% of each sale" value={x.detail} onChange={(e) => setX({ ...x, detail: e.target.value })} /></label><div><Button size="sm" disabled={busy}>Save answer</Button></div><ErrorText error={error} /></Form>;
}
export function AgreementForm({ id }: { id: string }) {
  const { op, busy, error } = useOp(), [x, setX] = useState({ title: "", text: "" });
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "agreement", id, agreement: x }, () => setX({ title: "", text: "" })); }}><label className="label">Name of the agreement<input className="input" required minLength={2} maxLength={160} value={x.title} onChange={(e) => setX({ ...x, title: e.target.value })} /></label><label className="label">Its text<textarea className="input" rows={6} required minLength={50} maxLength={60000} value={x.text} onChange={(e) => setX({ ...x, text: e.target.value })} /></label><div><Button size="sm" disabled={busy}>Save agreement</Button></div><ErrorText error={error} /></Form>;
}
export function PartnerForm({ id, was }: { id: string; was: { name: string; kind: Kind; website: string; contactName: string; contactEmail: string; nextStep: string; nextOn: string; renewsOn: string } }) {
  const { op, busy, error } = useOp(), [x, setX] = useState(was), t = (k: keyof typeof was, label: string, type = "text", max = 300) => <label className="label">{label}<input className="input" type={type} maxLength={max} value={x[k]} onChange={(e) => setX({ ...x, [k]: e.target.value })} /></label>;
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "update", id, partner: { ...x, nextOn: x.nextOn || null, renewsOn: x.renewsOn || null } }); }}>
    {t("name", "Name", "text", 120)}{t("website", "Website")}<label className="label">What are they?<select className="input" value={x.kind} onChange={(e) => setX({ ...x, kind: e.target.value as Kind })}>{KIND_KEYS.map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select></label>
    {t("contactName", "Contact person", "text", 120)}{t("contactEmail", "Their email", "email", 254)}{t("nextStep", "Next step")}{t("nextOn", "On which day", "date")}{t("renewsOn", "Renews or ends on", "date")}<div><Button size="sm" disabled={busy}>Save changes</Button></div><ErrorText error={error} /></Form>;
}
export function ResultForm({ id, month }: { id: string; month: string }) {
  const { op, busy, error } = useOp(), [x, setX] = useState({ month, currency: "NGN", orders: "", sales: "", earned: "" });
  const field = (k: "orders" | "sales" | "earned", label: string, step: string) => <label className="label">{label}<input className="input" type="number" required min={0} step={step} value={x[k]} onChange={(e) => setX({ ...x, [k]: e.target.value })} /></label>;
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "result", id, result: { month: x.month, currency: x.currency.toUpperCase(), orders: Number(x.orders), sales: Math.round(Number(x.sales) * 100), earned: Math.round(Number(x.earned) * 100) } }); }}>
    <div className="grid grid-cols-2 gap-3"><label className="label">Month<input className="input" type="month" required value={x.month} onChange={(e) => setX({ ...x, month: e.target.value })} /></label><label className="label">Currency<input className="input" required pattern="[A-Za-z]{3}" maxLength={3} value={x.currency} onChange={(e) => setX({ ...x, currency: e.target.value })} /></label></div>{field("orders", "Orders", "1")}{field("sales", "Sales", "0.01")}{field("earned", "What you earned", "0.01")}<div><Button size="sm" disabled={busy}>Save results</Button></div><ErrorText error={error} /></Form>;
}
export function RemovePartner({ id, name }: { id: string; name: string }) {
  const { op, busy, error, router } = useOp();
  return <><Button size="sm" disabled={busy} onClick={() => { if (confirm(`Remove ${name} with its pages, terms, messages and results?`)) void op({ op: "remove", id }, () => router.push("/partners")); }}>Remove partner</Button><ErrorText error={error} /></>;
}
export function InfarateForm() {
  const { op, busy, error } = useOp(), [x, setX] = useState({ baseUrl: "", key: "" });
  return <Form className="grid gap-3" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void op({ op: "infarate.connect", connection: x }, () => setX({ baseUrl: "", key: "" })); }}><label className="label">Address of its API<input className="input" inputMode="url" required maxLength={200} placeholder="https://" value={x.baseUrl} onChange={(e) => setX({ ...x, baseUrl: e.target.value })} /></label><label className="label">Your key<input className="input" type="password" autoComplete="new-password" required minLength={12} maxLength={500} value={x.key} onChange={(e) => setX({ ...x, key: e.target.value })} /></label><div><Button size="sm" disabled={busy}>Check and connect</Button></div><ErrorText error={error} /></Form>;
}
