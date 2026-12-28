import type { Metadata } from "next";
import Link from "next/link";
import { CHECKS_A_DAY, PARTS, publicStatus, share, type Day, type Part } from "@/ops/health";
import { fmtDate } from "@/components/ui";

export const metadata: Metadata = { title: "Does Torch work?", robots: { index: false } };
export const dynamic = "force-dynamic";

const colour = (d: Day) => { const miss = d.bad + d.missing; return miss <= 1 ? "bg-ok" : miss < CHECKS_A_DAY / 24 ? "bg-warn" : "bg-bad"; };
const said = (d: Day) => { const m = (d.bad + d.missing) * 5; return `${d.day}: ${m <= 5 ? "no problems" : m < 120 ? `about ${m} minutes with problems` : `about ${Math.round(m / 60)} hours with problems`}`; };
const WORDS = (x: boolean | null) => (x === null ? ["Not known right now", "text-muted"] : x ? ["Works", "text-ok"] : ["Has a problem", "text-bad"]) as [string, string];

/** Open to everyone, without signing in: the moment people need it is when they cannot get in. */
export default async function StatusPage() {
  const s = await publicStatus().catch(() => null), parts = Object.keys(PARTS) as Part[], open = s?.incidents.filter((i) => !i.solved_at) ?? [], past = s?.incidents.filter((i) => i.solved_at) ?? [];
  const bad = !s || parts.some((p) => s.now[p] === false), unsure = s && parts.some((p) => s.now[p] === null);
  return <main className="mx-auto max-w-2xl px-5 py-12"><p className="font-semibold">Torch <span className="text-ember">Growth</span></p>
    <h1 className="mt-6 text-3xl font-bold leading-tight">{!s ? "Torch cannot reach its data right now" : bad ? "Part of Torch has a problem" : open.length ? "Torch works, with a known problem" : unsure ? "Torch opens. The rest is not known yet" : "Everything works"}</h1>
    <p className="mt-2 text-muted">{bad ? "Work that waits goes on by itself when it works again." : "Torch checks itself every five minutes."}</p>
    {open.length > 0 && <section aria-label="Now" className="mt-8 border-l-4 border-warn pl-4">{open.map((i) => <article key={i.id} className="py-1"><p className="whitespace-pre-wrap break-words">{i.message}</p><p className="text-sm text-muted">Since {fmtDate(i.started_at, "Africa/Lagos")}</p></article>)}</section>}
    {s && <section aria-label="Parts of Torch" className="mt-10">{parts.map((p) => { const [word, tone] = WORDS(s.now[p]), pc = share(s.days[p]); return <div key={p} className="border-t border-line py-5"><div className="flex flex-wrap justify-between gap-x-4"><h2 className="font-semibold">{PARTS[p]}</h2><p className={`font-medium ${tone}`}>{word}</p></div>
      {s.days[p].length > 0 && <><ul aria-label={`${PARTS[p]}, day by day`} className="mt-3 flex h-8 gap-[3px]">{s.days[p].map((d) => <li key={d.day} title={said(d)} className={`h-full max-w-3 flex-1 rounded-[2px] ${colour(d)}`}><span className="sr-only">{said(d)}</span></li>)}</ul><p className="mt-2 text-sm text-muted">{pc === null ? "First check is coming" : `Worked in ${pc}% of the checks`}, {s.days[p].length === 1 ? "today" : `last ${s.days[p].length} days`}</p></>}</div>; })}</section>}
    {past.length > 0 && <section aria-label="Earlier problems" className="mt-8"><h2 className="text-lg font-semibold">Earlier problems</h2>{past.map((i) => <article key={i.id} className="border-t border-line py-4"><p className="whitespace-pre-wrap break-words">{i.message}</p>{i.solution && <p className="mt-1 whitespace-pre-wrap break-words">{i.solution}</p>}<p className="mt-1 text-sm text-muted">{fmtDate(i.started_at, "Africa/Lagos")} to {fmtDate(i.solved_at, "Africa/Lagos")}, Lagos time</p></article>)}</section>}
    <p className="mt-10 border-t border-line pt-4"><Link className="inline-flex min-h-11 items-center underline underline-offset-2" href="/login">Sign in to Torch</Link></p></main>;
}
