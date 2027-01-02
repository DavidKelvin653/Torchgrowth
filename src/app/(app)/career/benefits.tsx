import Link from "next/link";
import { Badge } from "@/components/ui";
import { PROGRAMMES } from "@/career/credits";
import type { View } from "@/career/store";
import { dateOf } from "./date";

const FREE = ["Your plan, one step a day and everything you recorded", "CVs as PDF and Word, and your portfolio page", "Saved roles, matching and reminders", "Practice with fixed feedback, without a limit", "Links to show your work"];
/** What someone gets and what they do not, each under its own state. Nothing here can be bought. */
export function Benefits({ me, network }: { me: View; network: { members: boolean; helpers: boolean } }) {
  const c = me.credits;
  return <><h2 className="text-xl font-semibold">My benefits</h2><section className="mt-4"><div className="flex items-center gap-2"><h3 className="text-lg font-semibold">Free</h3><Badge tone="ok">Available</Badge></div><ul className="mt-2 list-disc space-y-1 pl-5">{FREE.map((f) => <li key={f}>{f}</li>)}</ul><p className="mt-2 text-sm text-muted">It needs no credits and no payment card, and it stays when a plan ends.</p></section>
    <section className="mt-10"><h3 className="text-lg font-semibold">Coaching credits</h3><p className="mt-1">{c.left ? `You have ${c.left} ${c.left === 1 ? "credit" : "credits"}. The first ${c.left === 1 ? "one ends" : "ones end"} on ${dateOf(c.expires)}.` : "You have no credits now."} One credit is one written comment by an AI model on a practice answer. Credits are not money and cannot be sold or paid out.</p>
      <ul className="mt-3 divide-y divide-line border-y border-line">{PROGRAMMES.map((p) => { const e = c.earned.find((x) => x.key === p.key); return <li key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><p className="font-medium">{p.label}: {p.credits} credits</p><p className="text-sm text-muted">{e ? `Given on ${dateOf(e.at)}. They end after ${p.days} days.` : p.how}</p></div><Badge tone={e ? "ok" : "muted"}>{e ? "Earned" : !c.open ? "Unavailable" : c.given + p.credits > c.cap ? "All given out" : "Open"}</Badge></li>; })}</ul>
      {!c.open && <p className="mt-2 text-sm text-muted">The owner of this installation has not set aside any credits, so none are given out now.</p>}<p className="mt-2 text-sm text-muted">The coach works only in a business that you own and that has an AI model. Did something go wrong? <Link href="/help" className="underline">Ask support</Link>.</p></section>
    {(network.members || network.helpers) && <section className="mt-10"><div className="flex items-center gap-2"><h3 className="text-lg font-semibold">Member network</h3><Badge tone="ok">Available</Badge></div><p className="mt-2">{network.members ? "Ask other members for work, help or mentoring. " : "Prepare a text for a service elsewhere. "}<Link href="/network" className="underline">Open it</Link>.</p></section>}
    <section className="mt-10"><div className="flex items-center gap-2"><h3 className="text-lg font-semibold">Not built yet</h3><Badge>Planned</Badge></div><p className="mt-2">Partner offers and discounts, groups and events, verified skills and a live connection to TorchForge, WorkBridge, Learnova, TalkLift or Infarate. Torch sends none of them anything about you.</p></section></>;
}
