import { Calculator as Calc, ChartNoAxesColumnIncreasing, ChartPie, ClipboardList, History, Save } from "lucide-react";
import { DateTime } from "luxon";
import Link from "next/link";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { cash } from "@/ads/rules";
import { currencyOf } from "@/growth/screens";
import { monthOf, months, spentBy, weeks } from "@/growth/budget";
import { move, PLAN_CHANNELS, ratesOf, type Share } from "@/growth/plan-math";
import { Meter, Panel, Screen } from "@/components/screen";
import { AreaChart } from "@/components/charts";
import { Button } from "@/components/ui";
import { Calculator } from "./calculator";
import { Logo, NoPlan, Plan } from "./plan";

export const metadata = { title: "Budget Planner" };
const nameOf = (k: string) => PLAN_CHANNELS.find(([x]) => x === k)?.[1] ?? "Other";
export default async function BudgetPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { ws } = await requireWs(), sp = await searchParams, edit = atLeast(ws.role, "editor"), tab = ["forecast", "history", "calculator"].includes(sp.tab ?? "") ? sp.tab! : "", now = DateTime.now().setZone(ws.timezone), month = now.toFormat("yyyy-MM");
  const tabs = [{ key: "", label: "Allocation", icon: ChartPie, href: "/budget" }, { key: "forecast", label: "Forecast", icon: ChartNoAxesColumnIncreasing, href: "/budget?tab=forecast" }, { key: "history", label: "History", icon: History, href: "/budget?tab=history" }, { key: "calculator", label: "Calculator", icon: Calc, href: "/budget?tab=calculator" }];
  const head = { icon: ClipboardList, title: "Budget Planner", sub: "Plan and divide your ad budget for better results.", tabs, on: tab };
  if (tab === "calculator") return <Screen {...head}><Calculator ws={ws} /></Screen>;
  if (tab === "history") { const list = await months(ws.id); if (!list.length) return <Screen {...head}><Panel><NoPlan /></Panel></Screen>;
    const curs = [...new Set(list.map((m) => m.currency))], spent = new Map(await Promise.all(curs.map(async (c) => [c, await spentBy(ws, c, `${list.at(-1)!.month}-01`)] as const)));
    return <Screen {...head}>{list.map((m) => { const real = spent.get(m.currency)!.filter((s) => s.month === m.month), all = real.reduce((n, s) => n + s.spend, 0), keys = [...new Set([...m.shares.map((s) => s.key), ...real.map((s) => s.key)])]; return <Panel key={m.month} title={DateTime.fromISO(`${m.month}-01`).toFormat("LLLL yyyy")} sub={`Planned ${cash(m.total, m.currency)}, spent ${cash(all, m.currency)}`}><div className="relative overflow-x-auto"><table className="rows min-w-[420px]"><thead><tr><th>Channel</th><th>Share</th><th>Planned</th><th>Spent</th></tr></thead><tbody>{keys.map((k) => { const p = m.shares.find((s) => s.key === k)?.percent ?? 0; return <tr key={k}><td className="font-medium">{nameOf(k)}</td><td>{p}%</td><td>{cash((m.total * p) / 100, m.currency)}</td><td>{cash(real.filter((s) => s.key === k).reduce((n, s) => n + s.spend, 0), m.currency)}</td></tr>; })}</tbody></table></div></Panel>; })}</Screen>; }
  const saved = await monthOf(ws.id, month), currency = saved?.currency ?? (await currencyOf(ws.id)), past = await weeks(ws, currency);
  if (tab === "forecast") { const real = (await spentBy(ws, currency, `${month}-01`)).filter((s) => s.month === month), dayNo = now.day, length = now.daysInMonth!, spent = real.reduce((n, s) => n + s.spend, 0), pace = (spent / dayNo) * length, total = saved?.total ?? 0, days = Array.from({ length }, (_, i) => i + 1), sumTo = (d: number) => real.filter((s) => Number(s.day.slice(8)) <= d).reduce((n, s) => n + s.spend, 0);
    const says = !saved ? null : pace > total * 1.1 ? [`At this pace the month costs ${cash(pace, currency)}, more than planned.`, "text-warn"] : pace < total * 0.8 ? [`At this pace ${cash(Math.max(0, total - pace), currency)} of the plan stays unspent.`, "text-muted"] : ["The month is going as planned.", "text-ok"];
    return <Screen {...head}>{saved ? <><Panel title={`${now.toFormat("LLLL yyyy")}: spent and planned`} sub={`Day ${dayNo} of ${length}. Spent ${cash(spent, currency)} of ${cash(total, currency)}.`}><AreaChart title="Spent and planned money of this month" labels={days.map((d) => `${d} ${now.toFormat("LLL")}`)} series={[{ name: "Spent", ink: "var(--s1)", values: days.map((d) => (d <= dayNo ? sumTo(d) : null)) }, { name: "Planned", ink: "var(--s2)", values: days.map((d) => (total * d) / length) }]} format="money" currency={currency} /><p className={`mt-3 font-medium ${says![1]}`}>{says![0]}</p></Panel>
      <Panel title="By channel"><ul className="grid gap-4 md:grid-cols-2">{saved.shares.filter((s) => s.percent > 0).map((s) => { const plan = (total * s.percent) / 100, got = real.filter((r) => r.key === s.key).reduce((n, r) => n + r.spend, 0); return <li key={s.key} className="rounded-[12px] border border-line p-3"><div className="mb-2 flex items-center gap-3"><Logo k={s.key} /><b className="flex-1">{nameOf(s.key)}</b><span className="text-sm">{cash(got, currency)} of {cash(plan, currency)}</span></div><Meter value={plan ? (got / plan) * 100 : 0} label={`${nameOf(s.key)}: spent of the plan`} /></li>; })}</ul></Panel></> : <Panel><NoPlan /></Panel>}</Screen>; }
  // Without a plan, Torch begins with the last one, then with how the money was really split, then with equal parts.
  const last = saved ?? (await months(ws.id)).find((m) => m.currency === currency), by = PLAN_CHANNELS.map(([key]) => ({ key, n: past.filter((w) => w.key === key).reduce((n, w) => n + w.spend, 0) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 4), sum = by.reduce((n, x) => n + x.n, 0);
  const even: Share[] = [{ key: "meta", percent: 34 }, { key: "tiktok", percent: 33 }, { key: "youtube", percent: 33 }], shares = last?.shares ?? (by.length ? move(by.map((x) => ({ key: x.key, percent: (x.n / sum) * 100 })), by[0]!.key, Math.round((by[0]!.n / sum) * 100)) : even), month30 = past.slice(-40).filter((w) => w.week >= now.minus({ days: 28 }).toISODate()!).reduce((n, w) => n + w.spend, 0);
  const total = last?.total ?? (month30 > 0 ? Number(month30.toPrecision(2)) : 0);
  return <Screen {...head} action={edit && <Button type="submit" form="plan" variant="primary" size="lg"><Save size={19} aria-hidden /> Save Plan</Button>}>
    {!saved && total > 0 && <p className="text-sm text-muted">{last ? "Taken from your last plan." : "A start from what you spent lately."} Change what you like and save it for {now.toFormat("LLLL")}.</p>}
    <Plan key={`${month}${saved ? 1 : 0}`} start={{ month, currency, total, shares }} saved={Boolean(saved)} rates={ratesOf(past)} edit={edit} />
    <p className="text-sm text-muted">You pay the platforms yourself. To create ads and stop weak ones, use the <Link href="/promote" className="text-ember underline underline-offset-2">Ads Manager</Link>.</p></Screen>;
}
