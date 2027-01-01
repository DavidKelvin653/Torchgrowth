import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, Minus } from "lucide-react";
import { PageHeader, fmtDate } from "@/components/ui";
import { requireWs } from "@/lib/page";
import { currentStudio } from "@/domain/studios";
import { launchPlan } from "@/path/calendar";
import { readiness, todayOf, view } from "@/path/path";
import { LaunchDate } from "./date";

export const metadata = { title: "Launch calendar" };

/** Plans backwards from a date. It publishes nothing, and a date never makes something ready. */
export default async function Countdown() {
  const { ws, user } = await requireWs(), { on } = await currentStudio(user.id); if (!on) redirect("/");
  const w = { ws: ws.id, user: user.id, tz: ws.timezone }, [v, checks] = await Promise.all([view(w), readiness(w)]), p = v.path, today = todayOf(ws.timezone), day = (d: string) => fmtDate(`${d}T12:00:00Z`, ws.timezone, false);
  if (!p) return <><PageHeader title="Launch calendar" subtitle="It works backwards from your launch day, from where you are now." /><Link href="/path" className="font-medium text-ember">Choose a direction first</Link></>;
  const plan = p.launchOn ? launchPlan(today, p.launchOn, p.steps.filter((s) => s.state === "complete" || s.state === "skipped").map((s) => s.n)) : null, missing = checks.filter((c) => !c.ok).length;
  return <><PageHeader title="Launch calendar" subtitle={p.direction.title} /><LaunchDate key={p.launchOn} path={p.id} on={p.launchOn} min={today} />
    {plan && plan.days <= 0 && <p className="mt-4 max-w-3xl text-muted">That day is over. Choose a new one when you are ready.</p>}
    {plan && plan.days > 0 && <section aria-label="Plan" className="mt-8 max-w-3xl"><h2 className="text-lg font-semibold">{plan.days} {plan.days === 1 ? "day" : "days"} to go</h2>{plan.tight && <p className="mt-1 text-sm text-warn">That is soon, so only the last parts fit. A later day gives you time to hear from people first.</p>}
      <ol className="mt-3 divide-y divide-line border-y border-line">{plan.phases.map((x) => <li key={x.name} className="grid gap-x-6 py-3 sm:grid-cols-[190px_1fr]"><span className="text-sm text-muted sm:pt-0.5">{x.from === x.to ? day(x.from) : `${day(x.from)} to ${day(x.to)}`}</span><span><span className="block font-medium">{x.name}</span><span className="block text-sm text-muted">{x.do}</span></span></li>)}</ol><p className="mt-3 text-sm text-muted">From {day(plan.after)}: welcome the first people, ask what confused them, and fix that first.</p></section>}
    <section aria-label="Before you launch" className="mt-10 max-w-3xl"><h2 className="text-lg font-semibold">{missing ? `Not ready yet: ${missing} to finish` : "Ready when you are"}</h2><ul className="mt-2 divide-y divide-line border-y border-line">{checks.map((c) => <li key={c.label} className="flex items-start gap-3 py-3">{c.ok ? <Check size={18} className="mt-0.5 shrink-0 text-ok" aria-label="Done" /> : <Minus size={18} className="mt-0.5 shrink-0 text-muted" aria-label="Not yet" />}<span className="min-w-0">{c.label}{!c.ok && <Link href={c.href} className="block text-sm text-ember">{c.fix}</Link>}</span></li>)}</ul>
      <p className="mt-3 text-sm text-muted">This calendar publishes nothing. Posts and messages still go out only after your approval. <Link href="/launches" className="text-ember">Open Launches</Link> for the waiting-list page and drafts.</p></section></>;
}
