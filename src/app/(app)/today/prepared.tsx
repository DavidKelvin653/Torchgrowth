"use client";
import { useState } from "react";
import Link from "next/link";
import type { Work } from "@/domain/prepared";
import { Badge, Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { useOrders } from "../orders/ui";

const say = (w: Work) => { const who = w.customer ?? "The customer"; return ({ order: `${who} wants to order`, reply: `Answer ${who}`, confirm: `${who} said yes to ${w.number}`, nudge: `${who} has not answered ${w.number}`, tell: `Tell ${who} about ${w.number}`, remind: `${who} owes ${w.total} for ${w.number}`, restock: "Buy these again", book: `${who} wants ${w.when}`, visit: `Write to ${who} about a booking`, match: `Something new fits ${who}` })[w.kind]; };
const YES: Record<Work["kind"], string> = { order: "Create order and send summary", reply: "Send", confirm: "Confirm and send invoice", nudge: "Send", tell: "Send", remind: "Send reminder", restock: "Done", book: "Book and tell the customer", visit: "Send", match: "Send" };
type Done = { sent: boolean; reason: string | null; href: string | null; share: string | null };

function Step({ w, manage }: { w: Work; manage: boolean }) {
  const { op, busy, error } = useOrders("/api/work"), [photos, setPhotos] = useState(true), [text, setText] = useState<string | null>(null), [done, setDone] = useState<Done | null>(null), [gone, setGone] = useState(false);
  const share = (t: string) => `https://wa.me/${w.phone?.replace(/\D/g, "") ?? ""}?text=${encodeURIComponent(t)}`;
  if (gone) return null;
  if (done) return <li className="py-4"><p role="status">{done.sent ? "Done." : `Saved, but Torch did not send it. ${done.reason ?? ""}`}{done.href && <> <Link className="underline" href={done.href}>Open</Link></>}</p>{done.share && <Button asChild className="mt-2"><a target="_blank" rel="noreferrer" href={share(done.share)}>Send from your own WhatsApp</a></Button>}</li>;
  const ok = async () => { const r = await op("approve", { id: w.id, ...(text !== null ? { text } : {}), photos }, false); if (r) setDone(r as unknown as Done); };
  return <li className="grid grid-cols-[minmax(0,1fr)] gap-2 py-4">
    <h3 className="font-medium">{say(w)}{w.practice && <Badge className="ml-2">Practice</Badge>}</h3>
    {w.said && <p className="line-clamp-4 whitespace-pre-line break-words text-sm text-muted">“{w.said}”</p>}
    {w.items && <p className="whitespace-pre-line break-words">{w.items}</p>}
    {w.item && <p className="break-words text-sm">For: {w.item}</p>}
    {w.unread.length > 0 && <p className="text-sm text-warn">Torch did not understand “{w.unread.slice(0, 5).join(", ")}”. Read the message before you send.</p>}
    {w.address && <p className="break-words text-sm">Deliver to: {w.address}</p>}
    {w.total && ["order", "confirm"].includes(w.kind) && <p className="font-semibold tabular-nums">Total {w.total}</p>}
    {w.text && w.kind !== "remind" && (text === null ? <p className="whitespace-pre-line break-words border-l-2 border-line pl-3">{w.text}</p> : <textarea aria-label="Your reply" rows={4} maxLength={4000} className="input" value={text} onChange={(e) => setText(e.target.value)} />)}
    {w.photos.length > 0 && <div><ul className="flex flex-wrap gap-2">{w.photos.map((p) => <li key={p.assetId}><img src={`/api/assets/${p.assetId}/file`} alt={`Photo of ${p.caption}`} loading="lazy" className={`size-20 rounded-lg object-cover ${photos ? "" : "opacity-30"}`} /></li>)}</ul>
      {/* Cannot be changed before the page works, so what is ticked is always what is sent. */}
      {manage && <Form onSubmit={(e) => e.preventDefault()}><label className="mt-1 flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={photos} onChange={(e) => setPhotos(e.target.checked)} />Send {w.photos.length === 1 ? "this photo" : `these ${w.photos.length} photos`} too</label></Form>}</div>}
    {w.kind === "remind" && <p className="text-sm text-muted">The reminder uses your fixed reminder wording.</p>}
    {w.byAi && <p className="text-sm text-muted">Read by AI. Check it before you send.</p>}
    {w.note && <p className="text-sm text-warn">{w.note}</p>}
    {manage ? <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy || text?.trim() === ""} onClick={() => void ok()}>{YES[w.kind]}</Button>
      {["reply", "book", "visit", "match"].includes(w.kind) && text === null && <Button disabled={busy} onClick={() => setText(w.text ?? "")}>{w.kind === "book" ? "Edit message" : "Edit"}</Button>}
      {w.kind === "order" && <Button asChild><Link href={`/messaging?tab=inbox&t=${w.threadId}`}>Open chat</Link></Button>}
      {w.kind === "restock" && <Button asChild><a target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(w.text ?? "")}`}>Share on WhatsApp</a></Button>}
      <Button disabled={busy} onClick={() => void op("dismiss", { id: w.id }, false).then((r) => { if (r) setGone(true); })}>Not now</Button></div> : <p className="text-sm text-muted">A manager approves this.</p>}
    <ErrorText error={error} />
  </li>;
}
export function Prepared({ work, manage }: { work: Work[]; manage: boolean }) {
  return <ul className="divide-y divide-line">{work.map((w) => <Step key={w.id} w={w} manage={manage} />)}</ul>;
}

export function ByItself({ readAi, followUp, bookRemind, bookings, ai }: { readAi: boolean; followUp: boolean; bookRemind: boolean; bookings: boolean; ai: boolean }) {
  const { op, busy, error } = useOrders("/api/work"), [s, setS] = useState({ readAi, followUp, bookRemind });
  const save = (next: typeof s) => { const was = s; setS(next); void op("settings", { settings: next }).then((r) => { if (!r) setS(was); }); };
  const Row = ({ k, title, children }: { k: keyof typeof s; title: string; children: React.ReactNode }) => <label className="flex items-start gap-3 py-3"><input type="checkbox" role="switch" className="mt-1 size-5 shrink-0" disabled={busy} checked={s[k]} onChange={(e) => save({ ...s, [k]: e.target.checked })} /><span><span className="block font-medium">{title}</span><span className="block text-sm text-muted">{children}</span></span></label>;
  return <section id="by-itself" className="mt-12 max-w-2xl scroll-mt-24 border-t border-line pt-6"><h2 className="text-lg font-semibold">What Torch does by itself</h2>
    {Row({ k: "followUp", title: "Follow up on orders", children: "Between 9:00 and 19:00, Torch tells customers when an order is ready, on its way or due for fitting, and asks once when a summary has no answer for a day. The words are fixed, and it starts with new steps only." })}
    {(bookings || s.bookRemind) && Row({ k: "bookRemind", title: "Remind customers of booked times", children: <>Between 9:00 and 19:00, on the day before or the day itself, Torch sends one fixed reminder to each customer who booked. It starts with new reminders only. When a customer last wrote more than 24 hours ago, WhatsApp needs their recorded agreement to service messages and the approved wording “booking_reminder”, which you send for approval in <Link className="underline" href="/messaging?tab=templates">Templates</Link>. Until then such a reminder waits for you.</> })}
    {Row({ k: "readAi", title: "Let AI read customer chats", children: <>Torch can then prepare orders and replies from messages it cannot read with your records alone. The chat text goes to your AI provider and uses your AI budget. {ai ? "You still approve everything." : <>Add an AI provider first in <Link className="underline" href="/ai">AI Engine</Link>.</>}</> })}
    <ErrorText error={error} /></section>;
}
