import Link from "next/link";
import { requireWs } from "@/lib/page";
import { ARTICLES, GROUPS, findHelp, helpFor, type Article } from "@/lib/help";
import { promiseText } from "@/lib/support-time";
import { getSupport, myQuestions, pageName, whatsappLink } from "@/domain/support";
import { LESSONS } from "@/lib/lessons";
import { atLeast } from "@/lib/roles";
import { q1 } from "@/lib/db";
import { ShowMe } from "@/components/tour";
import { Badge, Button, PageHeader, fmtDate } from "@/components/ui";
import { AskForm, MoreForm, Solved } from "./ui";

export const metadata = { title: "Help" };
const h = "text-lg font-semibold";
const Rich = ({ text }: { text: string }) => <>{text.split("**").map((t, i) => (i % 2 ? <b key={i} className="font-semibold">{t}</b> : t))}</>;
const List = ({ rows, from }: { rows: Article[]; from: string }) => <ul className="mt-1 divide-y divide-line">{rows.map((a) => <li key={a.id}><Link className="flex min-h-12 items-center py-2 underline-offset-2 hover:underline" href={`/help?a=${a.id}${from}`}>{a.title}</Link></li>)}</ul>;

export default async function Help({ searchParams }: { searchParams: Promise<{ q?: string; a?: string; from?: string }> }) {
  const { ws, user } = await requireWs({ staff: true }), sp = await searchParams, staff = ws.role === "staff", all = ARTICLES.filter((a) => !staff || a.staff), one = all.find((a) => a.id === sp.a);
  const term = String(sp.q ?? "").trim().slice(0, 200), found = term ? findHelp(term, { staff }) : [], page = pageName(sp.from), here = helpFor(sp.from, staff), from = page ? `&from=${encodeURIComponent(String(sp.from).split(/[?#]/)[0]!)}` : "";
  const lessons = staff ? [] : LESSONS.filter((l) => atLeast(ws.role, l.need)), [support, mine, prefs] = await Promise.all([getSupport(), myQuestions(ws.id, user.id), q1<{ lessons: string[] }>(`SELECT lessons FROM user_prefs WHERE user_id=$1`, [user.id])]), learned = prefs?.lessons ?? [], lesson = lessons.find((l) => l.id === one?.id), wa = whatsappLink(support, ws.name, page), open = mine.filter((m) => m.status !== "closed"), closed = mine.filter((m) => m.status === "closed");
  return <div className="max-w-3xl">
    <PageHeader title="Help" subtitle="Short answers, one job at a time" />
    {user.role === "owner" && <p><Link className="inline-flex min-h-11 items-center underline underline-offset-2" href="/help/desk">Questions from businesses, and your support contact</Link></p>}
    <p><a className="inline-flex min-h-11 items-center underline underline-offset-2" href="/status">Does Torch work right now?</a></p>
    <form role="search" action="/help" className="mt-3 flex gap-2">{page && <input type="hidden" name="from" value={sp.from} />}<input name="q" type="search" defaultValue={term} maxLength={200} aria-label="What do you want to do?" placeholder="What do you want to do?" className="input min-w-0 flex-1" /><Button>Search</Button></form>
    {one ? <article className="mt-8"><Link href={`/help${from.replace("&", "?")}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">All help</Link><h2 className="mt-1 text-2xl font-semibold">{one.title}</h2>
        {lesson && <div className="mt-3"><ShowMe id={lesson.id} variant="primary">Show me on the page</ShowMe></div>}
        <ol className="mt-4 grid list-decimal gap-3 pl-5">{one.steps.map((s) => <li key={s} className="pl-1"><Rich text={s} /></li>)}</ol>
        {one.good && <><h3 className={`mt-6 ${h}`}>Good to know</h3><ul className="mt-2 grid list-disc gap-2 pl-5 text-muted">{one.good.map((s) => <li key={s} className="pl-1"><Rich text={s} /></li>)}</ul></>}
        {one.open && !staff && <p className="mt-6"><Button asChild variant={lesson ? "secondary" : "primary"}><Link href={one.open.href}>{one.open.label}</Link></Button></p>}</article>
      : term ? <section className="mt-8" aria-label="Results">{found.length ? <><h2 className={h}>Answers for “{term}”</h2><List rows={found} from={from} /></> : <p>Nothing in the guide fits “{term}”. Try fewer words, or ask us below.</p>}<Link href={`/help${from.replace("&", "?")}`} className="mt-2 inline-flex min-h-11 items-center text-sm underline underline-offset-2">All help</Link></section>
      : <>{lessons.length > 0 && <section aria-label="Learn by doing" className="mt-8"><h2 className={h}>Learn by doing</h2><p className="mt-1 text-sm text-muted">Torch lights up each button in turn, and you tap it. {lessons.filter((l) => learned.includes(l.id)).length} of {lessons.length} done.</p>
        <ul className="mt-1 divide-y divide-line">{lessons.map((l) => <li key={l.id} className="flex items-center gap-4 py-3"><span className="min-w-0 flex-1"><span className="block font-medium">{l.title}</span><span className="block text-sm text-muted">{l.about}</span></span>{learned.includes(l.id) && <Badge tone="ok">Done</Badge>}<ShowMe id={l.id}><span className="sr-only">Lesson: {l.title}. </span>Start</ShowMe></li>)}</ul></section>}
        {here.length > 0 && <section className="mt-8"><h2 className={h}>About {page}</h2><List rows={here} from={from} /></section>}
        <div className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">{GROUPS.map((g) => { const rows = all.filter((a) => a.group === g); return rows.length > 0 && <section key={g}><h2 className={h}>{g}</h2><List rows={rows} from={from} /></section>; })}</div></>}
    <section aria-label="Ask a person" className="mt-12 border-t border-line pt-6"><h2 className="text-xl font-semibold">Ask a person</h2>
      <p className="mt-1 max-w-prose text-muted">{support ? promiseText(support) : "We read every question. No answer time is promised yet."}</p>
      {wa && <p className="mt-3"><Button asChild variant="primary"><a href={wa} target="_blank" rel="noreferrer">Message us on WhatsApp</a></Button></p>}
      <AskForm from={sp.from ?? null} staff={staff} />
      <p className="mt-3 max-w-prose text-sm text-muted">We see your question, your email, your business name and the page you came from. We do not see your customers or your money. Never send a password, a card number or a secret key.</p></section>
    {open.length > 0 && <section aria-label="Your questions" className="mt-10"><h2 className={h}>Your questions</h2>{open.map((m) => <article key={m.id} aria-label="Question" className="border-b border-line py-4"><p className="flex flex-wrap items-center gap-2 text-sm text-muted">{fmtDate(m.created_at, ws.timezone)}{m.status === "answered" ? <Badge tone="ok">Answered</Badge> : <Badge>{m.due_at ? `Answer by ${fmtDate(m.due_at, ws.timezone)}` : "Waiting"}</Badge>}</p>
      <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">{m.messages.map((x) => <li key={x.id} className={`max-w-[90%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 ${x.from_support ? "bg-elevated" : "ml-auto bg-ember/15"}`}>{x.from_support && <span className="block text-xs text-muted">Support</span>}{x.body}</li>)}</ul>
      <div className="mt-3 flex flex-wrap items-start gap-2"><MoreForm key={m.messages.length} id={m.id} />{m.status === "answered" && <Solved id={m.id} />}</div></article>)}</section>}
    {closed.length > 0 && <details className="mt-6 border-t border-line"><summary className="flex min-h-12 cursor-pointer items-center font-medium">Solved ({closed.length})</summary><ul className="divide-y divide-line">{closed.map((m) => <li key={m.id} className="py-3">{m.messages.map((x) => <p key={x.id} className="whitespace-pre-wrap break-words"><span className="text-muted">{x.from_support ? "Support: " : "You: "}</span>{x.body}</p>)}</li>)}</ul></details>}
  </div>;
}
