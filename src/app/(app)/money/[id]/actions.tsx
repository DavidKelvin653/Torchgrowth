"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge, Button } from "@/components/ui";
import { Form, ErrorText } from "@/components/client";
import { plain, toMinor } from "@/lib/minor";
import { useMoney } from "../lists";

type D = { id: string; kind: "quote" | "invoice"; status: string; open: boolean; unsent: boolean; sent: boolean; disputed: boolean; owed: number; url: string | null; share: string; phone: string | null; hasMoney: boolean; invoiceId: string | null; currency: string };
const nowLocal = () => { const d = new Date(); return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
export function Actions({ doc: d, canEdit, manage, edits }: { doc: D; canEdit: boolean; manage: boolean; edits: boolean }) {
  const { op, busy, error, setError } = useMoney(), router = useRouter();
  const [note, setNote] = useState(""), [open, setOpen] = useState(false), [key, setKey] = useState("");
  const [f, setF] = useState({ source: "transfer", amount: "", at: "" });
  const what = d.kind, closed = ["cancelled", "refunded", "declined"].includes(d.status);
  return <aside className="grid content-start gap-2">
    {manage && d.unsent && !closed && <><Button variant="primary" disabled={busy} onClick={() => void op("doc.send", { id: d.id, message: true }).then((r) => { if (r) setNote(r.sent ? `On its way by ${String(r.via)}.` : `Ready, but not sent by Torch. ${String(r.reason)}. Share it yourself below.`); })}>Send to customer</Button><Button disabled={busy} onClick={() => void op("doc.send", { id: d.id, message: false })}>Get a link to share</Button></>}
    {!manage && d.unsent && !closed && <p className="text-sm text-muted">A manager sends this {what}.</p>}
    {d.url && !closed && <>{d.phone && <Button asChild><a target="_blank" rel="noreferrer" href={`https://wa.me/${d.phone.replace(/\D/g, "")}?text=${encodeURIComponent(d.share)}`}>Share on your WhatsApp</a></Button>}<Button onClick={() => void navigator.clipboard.writeText(d.url!).then(() => setNote("Link copied."), () => setNote(d.url!))}>Copy link</Button><Button asChild><a href={d.url} target="_blank" rel="noreferrer">See what the customer sees</a></Button></>}
    {note && <p role="status" className="break-words text-sm text-muted">{note}</p>}
    {canEdit && <Button asChild><Link href={`/money/${d.id}?edit=1`}>Edit</Link></Button>}
    {what === "quote" && d.status === "accepted" && edits && (d.invoiceId ? <Button asChild variant="primary"><Link href={`/money/${d.invoiceId}`}>Open its invoice</Link></Button> : <Button variant="primary" disabled={busy} onClick={() => void op("quote.invoice", { id: d.id }).then((r) => { if (r) router.push(`/money/${String(r.id)}`); })}>Create invoice</Button>)}
    {manage && what === "invoice" && d.open && <>
      {!open ? <Button onClick={() => { setOpen(true); setKey(crypto.randomUUID()); setF({ source: "transfer", amount: plain(d.owed), at: nowLocal() }); }}>Record cash or transfer</Button> : <Form className="grid gap-3 rounded-[10px] border border-line p-4" onSubmit={(e) => { e.preventDefault(); const amount = toMinor(f.amount); if (!amount) return setError("Enter an amount such as 12,500"); void op("payment.record", { payment: { invoiceId: d.id, source: f.source, amount, paidAt: new Date(f.at).toISOString(), key } }).then((r) => { if (r) setOpen(false); }); }}>
        <p className="text-sm">Check your bank account or cash first. A screenshot or alert can be fake.</p>
        <label className="label !mb-0">How<select className="input mt-1.5" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option value="transfer">Bank transfer</option><option value="cash">Cash</option><option value="card_terminal">Card machine</option></select></label><label className="label !mb-0">Amount<input required inputMode="decimal" className="input mt-1.5" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label><label className="label !mb-0">When<input required type="datetime-local" className="input mt-1.5" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /></label>
        <Button variant="primary" disabled={busy}>Record under my name</Button><Button type="button" onClick={() => setOpen(false)}>Close</Button></Form>}
      <Button disabled={busy || d.disputed} onClick={() => void op("remind", { id: d.id }).then((r) => { if (r) setNote(r.queued ? "Reminder is on its way." : String(r.reason)); })}>Send a reminder now</Button>
      <Button disabled={busy} onClick={() => void op("doc.dispute", { id: d.id, on: !d.disputed })}>{d.disputed ? "Dispute is settled" : "Mark as disputed"}</Button></>}
    {manage && !closed && d.status !== "paid" && !d.hasMoney && <Button disabled={busy} onClick={() => { if (confirm(`Cancel this ${what}? This cannot be undone.`)) void op("doc.cancel", { id: d.id }); }}>Cancel {what}</Button>}
    <ErrorText error={error} />
  </aside>;
}
type P = { id: string; amount: string; refunded: string | null; status: string; source: string; by: string | null; reason: string | null; test: boolean; when: string; receipt: string | null };
/** The three answers staff may rely on: confirmed by Paystack, not confirmed, needs review. */
export function PaymentRow({ p, manage, edits }: { p: P; manage: boolean; edits: boolean }) {
  const { op, busy, error } = useMoney(), byHand = p.source !== "paystack";
  const [tone, label] = p.status === "confirmed" ? (byHand ? (["info", `Recorded by ${p.by ?? "a manager"}`] as const) : (["ok", "Confirmed by Paystack"] as const)) : p.status === "review" ? (["warn", "Needs review"] as const) : p.status === "void" ? (["muted", "Withdrawn"] as const) : p.status === "set_aside" ? (["muted", "Set aside"] as const) : (["bad", "Not confirmed"] as const);
  return <li className="py-4"><div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium tabular-nums">{p.amount}{p.test ? " (test)" : ""}</span><Badge tone={tone}>{label}</Badge></div><p className="text-sm text-muted">{{ paystack: "Paystack", cash: "Cash", transfer: "Bank transfer", card_terminal: "Card machine" }[p.source]}, {p.when}{p.refunded ? `, ${p.refunded} refunded` : ""}{p.reason ? `. ${p.reason}` : ""}</p>
    <div className="mt-2 flex flex-wrap gap-2">{p.receipt && <Button asChild size="sm"><a href={p.receipt} target="_blank" rel="noreferrer">Receipt</a></Button>}{edits && !byHand && ["pending", "confirmed", "failed", "abandoned"].includes(p.status) && <Button size="sm" disabled={busy} onClick={() => void op("payment.check", { id: p.id })}>Ask Paystack again</Button>}
      {manage && byHand && p.status === "confirmed" && <><Button size="sm" disabled={busy} onClick={() => { const a = toMinor(prompt("How much did you give back?") ?? ""); if (a) void op("payment.refund", { id: p.id, amount: a }); }}>Record a refund</Button><Button size="sm" disabled={busy} onClick={() => { const reason = prompt("Entered by mistake? Say why."); if (reason) void op("payment.void", { id: p.id, reason }); }}>Entered by mistake</Button></>}</div><ErrorText error={error} /></li>;
}
