import Link from "next/link";
import { env } from "@/lib/env";
import { show } from "@/lib/minor";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { listAccounts } from "@/payments/payments";
import { getSettings, listDocs, listExpenses, moneySummary, openPromises, toReview } from "@/payments/records";
import { Badge, Button, cn, Empty, fmtDate, PageHeader } from "@/components/ui";
import { Expenses, Promises, Review } from "./lists";
import { Account, PaymentSettings } from "./settings";
import { statusOf } from "./status";
import { Commission } from "./commission";
import { Payroll } from "./payroll";
import { Bills } from "./bills";
import { MoneyReport } from "./report";
import { FindMoney, PaidAfter } from "./proof";

export const metadata = { title: "Money" };
const VIEWS = [["open", "Open"], ["late", "Late"], ["quotes", "Quotes"], ["all", "All"], ["report", "Report"], ["find", "Find money"], ["recovered", "Paid after follow-up"], ["expenses", "Expenses"], ["commission", "Commission"], ["payroll", "Payroll"], ["settings", "Payment settings"]] as const;

export default async function Money({ searchParams }: { searchParams: Promise<{ view?: string; person?: string; month?: string; slip?: string }> }) {
  const { ws, user } = await requireWs(), sp = await searchParams, v = sp.view, view = VIEWS.some(([k]) => k === v) ? (v as (typeof VIEWS)[number][0]) : "open";
  const manage = atLeast(ws.role, "manager");
  const [sum, review, promises, accounts] = await Promise.all([moneySummary(ws.id), toReview(ws.id), openPromises(ws.id), listAccounts(ws.id)]);
  const docs = ["report", "expenses", "settings", "find", "recovered", "commission", "payroll"].includes(view) ? [] : await listDocs(ws.id, view as "open");
  const live = accounts.find((a) => a.mode === "live"), main = sum.debt[0];
  return (
    <>
      <PageHeader title="Money" subtitle="Invoices, payments, expenses and what you earned" action={<Button asChild variant="primary"><Link href="/money/new">New invoice</Link></Button>} />
      {live?.status === "rejected" && <p role="alert" className="mt-4 rounded-[10px] border border-bad/40 bg-bad/10 px-3 py-2 text-sm">Paystack refused your key, so customers cannot pay online. <Link className="underline" href="/money?view=settings">Connect it again</Link></p>}
      <section aria-label="Summary" className="mt-6 grid gap-8 sm:grid-cols-[1.2fr_1fr]">
        <div><h2 className="text-sm text-muted">Owed to you</h2>{sum.debt.length ? sum.debt.map((d) => <p key={d.currency} className="mt-1 text-3xl font-semibold tabular-nums">{show(d.total, d.currency)}</p>) : <p className="mt-1 text-3xl font-semibold">Nothing</p>}
          {main && <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">{([["Not due yet", main.not_due], ["1 to 30 days late", main.d30], ["31 to 60 days late", main.d60], ["Over 60 days late", main.older]] as const).filter(([, n]) => Number(n) > 0).map(([l, n]) => <div key={l}><dt className="text-muted">{l}</dt><dd className="tabular-nums">{show(n, main.currency)}</dd></div>)}</dl>}</div>
        <div><h2 className="text-sm text-muted">This month</h2>{sum.moved.length ? sum.moved.map((m) => <dl key={m.currency} className="mt-1 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums"><dt>Money in</dt><dd className="text-right">{show(m.money_in, m.currency)}</dd><dt>Expenses</dt><dd className="text-right">{show(m.money_out, m.currency)}</dd><dt className="font-medium">Left over</dt><dd className="text-right font-medium">{show(Number(m.money_in) - Number(m.money_out), m.currency)}</dd></dl>) : <p className="mt-1 text-muted">No payments or expenses recorded yet.</p>}</div>
      </section>
      {(review.length > 0 || promises.length > 0) && <section className="mt-10"><h2 className="text-xl font-semibold">Needs you</h2><Review manage={manage} rows={review.map((r) => ({ id: r.id, amount: show(r.amount, r.currency), reason: r.reason ?? "", number: r.number, invoiceId: r.invoice_id, test: r.mode === "test", when: fmtDate(r.paid_at, ws.timezone) }))} /><Promises manage={manage} rows={promises} /></section>}
      <nav aria-label="Money views" className="mt-10 flex gap-1 overflow-x-auto border-b border-line">{VIEWS.map(([k, l]) => <Link key={k} href={`/money?view=${k}`} aria-current={view === k ? "page" : undefined} className={cn("whitespace-nowrap border-b-2 px-3 py-3 text-sm", view === k ? "border-ember font-medium" : "border-transparent text-muted")}>{l}</Link>)}</nav>
      {view === "settings" ? <><Account owner={ws.role === "owner"} accounts={accounts.map((a) => ({ mode: a.mode, status: a.status, signing: a.has_signing, last: a.last_event_at ? fmtDate(a.last_event_at, ws.timezone) : null, url: `${env().APP_BASE_URL.replace(/\/+$/, "")}/api/payments/webhooks/${a.id}` }))} /><PaymentSettings manage={manage} s={await getSettings(ws.id)} /></>
        : view === "find" ? <FindMoney ws={ws} /> : view === "recovered" ? <PaidAfter ws={ws} /> : view === "commission" ? <Commission ws={ws} userId={user.id} person={sp.person} month={sp.month} />
        : view === "payroll" ? <Payroll ws={ws} userId={user.id} slip={sp.slip} />
        : view === "report" ? <MoneyReport ws={ws} month={sp.month} />
        : view === "expenses" ? <><Bills ws={ws} manage={manage} currency={main?.currency ?? sum.moved[0]?.currency ?? "NGN"} /><Expenses manage={manage} rows={(await listExpenses(ws.id)).map((e) => ({ ...e, amount: show(e.amount, e.currency) }))} today={new Intl.DateTimeFormat("en-CA", { timeZone: ws.timezone }).format(new Date())} /></>
        : docs.length ? <ul className="divide-y divide-line">{docs.map((d) => { const st = statusOf(d, d.days_late); return <li key={d.id}><Link href={`/money/${d.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-4 hover:bg-elevated/50 sm:px-2"><span className="min-w-0 truncate font-medium">{d.customer ?? (d.walk_in ? "Counter sale" : "Deleted customer")}</span><span className="text-right font-medium tabular-nums">{show(d.total, d.currency)}</span><span className="text-sm text-muted">{d.number}{d.due_on && d.kind === "invoice" ? `, due ${fmtDate(`${d.due_on}T12:00:00Z`, "UTC", false)}` : ""}</span><span className="justify-self-end">{d.test && <Badge className="mr-1">Test</Badge>}<Badge tone={st.tone}>{st.label}</Badge></span></Link></li>; })}</ul>
        : <div className="mt-6"><Empty title={view === "late" ? "No late invoices" : view === "quotes" ? "No quotes yet" : "No invoices yet"}>{view === "late" ? "Invoices past their due date appear here." : "Create one and share its link on WhatsApp."}</Empty></div>}
      {view !== "settings" && <p className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">Download for your accountant:{(["invoices", "payments", "expenses"] as const).map((w) => <a key={w} className="underline" href={`/api/payments/export?ws=${ws.id}&what=${w}`}>{w}</a>)}</p>}
    </>
  );
}
