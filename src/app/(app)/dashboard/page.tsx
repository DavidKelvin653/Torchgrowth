import Link from "next/link";
import { Activity, CalendarDays, ChartNoAxesColumn, House, Plus, ShoppingCart, SquareCheckBig, TrendingUp, Users, UsersRound } from "lucide-react";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { q } from "@/lib/db";
import { failedJobs } from "@/domain/ops";
import { today } from "@/orders/today";
import { coachView } from "@/rise/coach";
import { campaignRows, currencyOf, dailyNumbers, rolling, sumDays } from "@/growth/screens";
import { Button, Empty } from "@/components/ui";
import { AreaChart, Pick } from "@/components/charts";
import { Kpis, Panel, Screen, ViewAll, changeOf } from "@/components/screen";
import { CampaignTable } from "../campaigns/rows";
import { ActivityView } from "./activity";
import { AddTodo, TodoList, type Todo } from "./tasks";

export const metadata = { title: "Dashboard" };
const TABS = [{ key: "", label: "Overview", icon: ChartNoAxesColumn, href: "/dashboard" }, { key: "activity", label: "Activity", icon: Activity, href: "/dashboard?tab=activity" }, { key: "tasks", label: "Tasks", icon: SquareCheckBig, href: "/dashboard?tab=tasks" }];

async function todos(ws: Parameters<typeof coachView>[0], user: string, roomy: boolean): Promise<Todo[]> {
  const [list, coach, drafts, leads, jobs, decided] = await Promise.all([
    today(ws.id, ws.timezone), coachView(ws, user),
    q<{ posts: number; unclear: number; ads: number; accounts: number }>(`SELECT (SELECT count(*)::int FROM posts WHERE workspace_id=$1 AND status='AWAITING_APPROVAL') posts, (SELECT count(*)::int FROM posts WHERE workspace_id=$1 AND status='NEEDS_RECONCILIATION') unclear, (SELECT count(*)::int FROM ad_campaigns WHERE workspace_id=$1 AND state='draft') ads, (SELECT count(*)::int FROM social_connections WHERE workspace_id=$1 AND status IN ('REAUTH_REQUIRED','ACCOUNT_MISMATCH','PENDING_CONFIRMATION')) accounts`, [ws.id]),
    q<{ n: number }>(`SELECT count(*)::int n FROM contacts WHERE workspace_id=$1 AND lifecycle='lead' AND source<>'import' AND (created_at AT TIME ZONE $2)::date=(now() AT TIME ZONE $2)::date`, [ws.id, ws.timezone]), failedJobs(5),
    q<{ n: number }>(`SELECT count(*)::int n FROM proposals WHERE workspace_id=$1 AND decided_at IS NOT NULL AND decided_by LIKE 'user:%' AND (decided_at AT TIME ZONE $2)::date=(now() AT TIME ZONE $2)::date`, [ws.id, ws.timezone]),
  ]);
  const d = drafts[0]!, s = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("#", String(n))), mine = coach.tasks.filter((t) => t.kind === "task"), day = (t: { due: string | null }) => t.due === null || t.due <= list.day || roomy;
  const found: Todo[] = [
    ...list.needs.map((n) => ({ id: null, text: n.title, note: n.detail, href: n.href, done: false })),
    ...(d.unclear ? [{ id: null, text: s(d.unclear, "Check whether a post went out", "Check whether # posts went out"), href: "/history?tab=problems", done: false }] : []),
    ...(list.count.chats ? [{ id: null, text: s(list.count.chats, "Answer a customer", "Answer # customers"), href: "/messaging?tab=inbox", done: false }] : []),
    ...(list.count.late ? [{ id: null, text: s(list.count.late, "Finish a late order", "Finish # late orders"), href: "/today", done: false }] : []),
    ...(leads[0]!.n ? [{ id: null, text: s(leads[0]!.n, "Look at a new lead", "Look at # new leads"), href: "/crm?stage=lead", done: false }] : []),
    ...(d.posts ? [{ id: null, text: s(d.posts, "Approve a post", "Approve # posts"), href: "/history?tab=drafts", done: false }] : []),
    ...(d.ads ? [{ id: null, text: s(d.ads, "Check a campaign draft", "Check # campaign drafts"), href: "/campaigns?tab=drafts", done: false }] : []),
    ...(d.accounts ? [{ id: null, text: s(d.accounts, "Sign in to an account again", "Sign in to # accounts again"), href: "/connections", done: false }] : []),
    ...(jobs.length ? [{ id: null, text: s(jobs.length, "See why a job in the background failed", "See why # jobs in the background failed"), href: "/dashboard?tab=activity", done: false }] : []),
  ];
  return [...mine.filter((t) => t.state === "done").map((t) => ({ id: t.id, text: t.text, done: true })).slice(0, roomy ? 20 : 1), ...(decided[0]!.n ? [{ id: null, text: s(decided[0]!.n, "Decide on a proposal", "Decide on # proposals"), done: true }] : []), ...mine.filter((t) => t.state === "open" && day(t)).map((t) => ({ id: t.id, text: t.text, done: false, late: t.late })), ...found];
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ tab?: string; range?: string; days?: string }> }) {
  const { ws, user } = await requireWs(), p = await searchParams, tab = p.tab === "activity" || p.tab === "tasks" ? p.tab : "", edit = atLeast(ws.role, "editor");
  const head = { icon: House, title: "Dashboard", sub: "Your growth at a glance.", tabs: TABS, on: tab, action: edit ? <Button asChild variant="primary" size="lg"><Link href="/campaigns?tab=new"><Plus size={22} aria-hidden /> Create campaign</Link></Button> : undefined };
  if (tab === "activity") return <Screen {...head}><ActivityView ws={ws} range={p.range === "30" ? 30 : 7} /></Screen>;
  if (tab === "tasks") { const list = await todos(ws, user.id, true); return <Screen {...head}><Panel title="Tasks" icon={<SquareCheckBig size={26} aria-hidden />} sub="Tick your own tasks here. The others come from your records and go away when they are done." className="max-w-3xl">{list.length ? <TodoList items={list} roomy /> : <p className="text-muted">Nothing waits for you.</p>}<AddTodo /></Panel></Screen>; }
  const days = p.days === "7" ? 7 : p.days === "90" ? 90 : 30, cur = await currencyOf(ws.id), [d, rows, list] = await Promise.all([dailyNumbers(ws, days, cur), campaignRows(ws, days, 6), todos(ws, user.id, false)]), now = sumDays(d.slice(days)), was = sumDays(d.slice(0, days)), n = (x: number) => x.toLocaleString("en-GB"), fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return <Screen {...head}>
    <Kpis cols="lg:grid-cols-4" items={[
      { label: "Reach", value: n(now.reach), icon: UsersRound, change: changeOf(now.reach, was.reach), href: "/analytics" }, { label: "Leads", value: n(now.leads), icon: Users, change: changeOf(now.leads, was.leads), href: "/crm" },
      { label: "Sales", value: n(now.sales), icon: ShoppingCart, change: changeOf(now.sales, was.sales), href: "/conversions" }, { label: "ROAS", value: now.roas === null ? "—" : `${now.roas.toFixed(2)}x`, icon: TrendingUp, change: changeOf(now.roas, was.roas, { kind: "times" }), none: now.roas === null ? "No ad money spent" : undefined, href: "/promote?view=reports" },
    ]} />
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
      <Panel title={`${days}-Day Performance`} right={<div className="flex items-center gap-4"><span className="flex items-center gap-2 text-sm"><span aria-hidden className="size-2.5 rounded-full bg-[var(--s1)]" />Reach</span><Pick name="days" label="Period" value={String(days)} options={[["30", "Last 30 days"], ["7", "Last 7 days"], ["90", "Last 90 days"]]} /></div>}>
        {d.some((x) => x.reach > 0) ? <AreaChart title={`People reached in the ${days} days up to each day`} labels={d.slice(days).map((x) => fmt.format(new Date(x.day)))} legend="none" height={210} series={[{ name: "Reach", ink: "var(--s1)", values: rolling(d.map((x) => x.reach), days) }]} /> : <Empty title="Nobody was counted yet">Reach comes from the numbers of your published posts and ads. <Link href="/connections" className="text-ember underline">Connect an account</Link> or publish something first.</Empty>}
      </Panel>
      <Panel title="Today’s Tasks" icon={<SquareCheckBig size={27} aria-hidden />} right={list.length > 5 ? <ViewAll href="/dashboard?tab=tasks">All {list.length}</ViewAll> : undefined}><div className="border-t border-line">{list.length ? <TodoList items={list.slice(0, 5)} /> : <p className="flex items-center gap-2 py-3 text-muted"><CalendarDays size={18} aria-hidden />Nothing waits for you today.</p>}</div>{list.length < 5 && <Link href="/dashboard?tab=tasks" className="mt-2 inline-flex min-h-10 items-center gap-2 text-sm text-ember"><Plus size={16} aria-hidden />Add a task</Link>}</Panel>
    </div>
    <Panel title="Recent Campaigns" right={<ViewAll href="/campaigns">View All</ViewAll>}>{rows.length ? <CampaignTable rows={rows.slice(0, 5)} tz={ws.timezone} edit={edit} /> : <Empty title="No campaigns yet">{edit ? "Tap Create campaign. Torch writes the texts and makes the pictures." : "Your team has not made one yet."}</Empty>}</Panel>
  </Screen>;
}
