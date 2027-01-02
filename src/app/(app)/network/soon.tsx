import Link from "next/link";
import type { soonMeetings } from "@/network/meetings";

/** Meetings until tomorrow evening, on every view of the network. */
export const Soon = ({ x }: { x: Awaited<ReturnType<typeof soonMeetings>> }) => x.length ? <ul aria-label="Meetings soon" className="mt-6 grid gap-2">{x.map((m) => <li key={m.id} className={`border-l-2 pl-4 [overflow-wrap:anywhere] ${m.on ? "border-ok" : "border-warn"}`}><Link href={`/network?view=groups&g=${m.group}`} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">{m.title}</Link><p className="text-sm text-muted">{m.on ? `You come ${m.when}${m.place ? `, ${m.place}` : ""}` : m.cancelled ? `Planned for ${m.when}, cancelled` : `Planned for ${m.when}, being checked. Do not go before it is open again.`}</p></li>)}</ul> : null;
