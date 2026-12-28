import Link from "next/link";
import { notFound } from "next/navigation";
import { requireWs } from "@/lib/page";
import { desk, deskNumbers, getSupport } from "@/domain/support";
import { promiseText } from "@/lib/support-time";
import { Badge, PageHeader, fmtDate } from "@/components/ui";
import { DeskReply, SupportForm } from "../ui";

export const metadata = { title: "Support" };
/** For the owner of this installation only. It shows what people wrote, never the data of a business. */
export default async function Desk() {
  const { ws, user } = await requireWs(); if (user.role !== "owner") notFound();
  const [rows, n, s] = await Promise.all([desk(), deskNumbers(), getSupport()]), open = rows.filter((r) => r.status === "open"), done = rows.filter((r) => r.status !== "open");
  const Q = ({ r }: { r: (typeof rows)[number] }) => <article aria-label={`Question from ${r.business}`} className="border-b border-line py-5"><h3 className="break-words font-semibold">{r.business}</h3><p className="flex flex-wrap items-center gap-2 break-words text-sm text-muted">{r.email ?? "Deleted account"}{r.page ? `, on ${r.page}` : ""}{r.status === "open" ? r.due_at ? <Badge tone={r.late ? "bad" : "warn"}>{r.late ? "Late, was due" : "Answer by"} {fmtDate(r.due_at, ws.timezone)}</Badge> : <Badge tone="warn">Waiting since {fmtDate(r.waiting_since, ws.timezone)}</Badge> : <Badge tone="ok">{r.status === "closed" ? "Closed" : "Answered"}</Badge>}</p>
    <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2">{r.messages.map((m) => <li key={m.id} className={`max-w-[90%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 ${m.from_support ? "ml-auto bg-ember/15" : "bg-elevated"}`}>{m.body}</li>)}</ul><DeskReply key={r.messages.length} id={r.id} closed={r.status === "closed"} /></article>;
  return <div className="max-w-3xl"><Link href="/help" className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">Help</Link><PageHeader title="Support" subtitle="Questions from the businesses on this Torch" />
    <section aria-label="Questions" className="mt-6"><h2 className="text-lg font-semibold">Questions{open.length > 0 && ` (${open.length})`}</h2>{open.length ? open.map((r) => <Q key={r.id} r={r} />) : <p className="mt-1 text-muted">Nobody is waiting for you.</p>}{n.promised > 0 && <p className="mt-3 text-sm text-muted">In the last 30 days you answered {n.kept} of {n.promised} in the promised time.</p>}</section>
    {done.length > 0 && <details className="mt-4 border-t border-line"><summary className="flex min-h-12 cursor-pointer items-center font-medium">Answered in the last 30 days ({done.length})</summary>{done.map((r) => <Q key={r.id} r={r} />)}</details>}
    <section aria-label="Support contact" className="mt-10 border-t border-line pt-6"><h2 className="text-lg font-semibold">Your support contact</h2><p className="mt-1 max-w-prose text-muted">{s ? promiseText(s) : "Not saved yet. Until then nobody sees a number or an answer time."}</p><SupportForm value={{ whatsapp: s?.whatsapp ?? "", days: s?.days ?? [1, 2, 3, 4, 5], opens: s?.opens ?? "09:00", closes: s?.closes ?? "17:00", replyHours: s?.replyHours ?? 8 }} /></section></div>;
}
