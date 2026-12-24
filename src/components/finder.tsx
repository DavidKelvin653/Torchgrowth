"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FinderItem } from "@/domain/money-finder";
import { Button } from "./ui";
import { ErrorText, useAction, useApi } from "./client";

/** One item, one action. `can` says what this person's role may do. */
export function FinderRow({ item, can, primary = false }: { item: FinderItem; can: { act: boolean; edit: boolean }; primary?: boolean }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [note, setNote] = useState("");
  const a = item.action, v = primary ? "primary" as const : "secondary" as const;
  const hide = (days: number) => run(() => api("/api/payments", { body: { op: "finder.hide", key: item.key, days } }));
  const remind = (invoiceId: string) => run(async () => { const r = await api<{ queued: boolean; reason: string | null }>("/api/payments", { body: { op: "remind", id: invoiceId } }); setNote(r.queued ? "Reminder is on its way." : `Not sent. ${r.reason}`); });
  const start = (id: string) => run(async () => { const r = await api<{ href?: string }>("/api/proposals", { body: { id, decision: "approve" } }); if (r.href) router.push(r.href); });
  return <article aria-label={item.title} className="grid gap-x-6 gap-y-3 py-4 sm:grid-cols-[1fr_auto]">
    <div className="min-w-0"><h3 className="font-medium">{item.title}</h3><p className="text-sm text-muted">{item.detail}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {a.type === "open" && <Button asChild size="sm" variant={v}><Link href={a.href}>{a.label}</Link></Button>}
        {a.type === "share" && <Button asChild size="sm" variant={v}><a href={a.url} target="_blank" rel="noreferrer" onClick={() => { if (can.edit) void hide(3); }}>{a.label}</a></Button>}
        {a.type === "remind" && (can.act ? <Button size="sm" variant={v} disabled={busy || Boolean(note)} onClick={() => void remind(a.invoiceId)}>Send a reminder</Button> : <Button asChild size="sm"><Link href={`/money/${a.invoiceId}`}>Open invoice</Link></Button>)}
        {a.type === "mission" && <>{can.act && <Button size="sm" variant={v} disabled={busy} onClick={() => void start(a.proposalId)}>Start the mission</Button>}<Button asChild size="sm" variant="ghost"><Link href={`/opportunities#${a.proposalId}`}>Details</Link></Button></>}
        {can.edit && <Button size="sm" variant="ghost" disabled={busy} aria-label={`Not now: ${item.title}`} onClick={() => void hide(7)}>Not now</Button>}
      </div>
      {note && <p role="status" className="mt-2 text-sm">{note}</p>}<ErrorText error={error} /></div>
    {item.amount && <p className="row-start-1 sm:col-start-2 sm:text-right"><b className="text-xl font-semibold tabular-nums">{item.amount}</b><span className="ml-2 text-sm text-muted sm:ml-0 sm:block">{item.amountLabel}</span></p>}
  </article>;
}
