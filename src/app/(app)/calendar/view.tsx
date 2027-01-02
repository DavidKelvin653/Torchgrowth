import Link from "next/link";
import { DateTime } from "luxon";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { calendarItems } from "@/lib/queries";
import { Badge, Button, Card, Empty, PageHeader, POST_STATUS, StatusBadge, cn } from "@/components/ui";

const BORDER: Record<string, string> = { ok: "border-ok/50 bg-ok/5", bad: "border-bad/50 bg-bad/5", warn: "border-warn/50 bg-warn/5", info: "border-info/50 bg-info/5", ember: "border-ember/50 bg-ember/5", muted: "border-line" };

/** The month with its posts. `base` is the page it stands on. */
export async function CalendarView({ ws, m, base, head = true }: { ws: { id: string; timezone: string }; m?: string; base: string; head?: boolean }) {
  const sp = { m }, to = (x: string) => `${base}${base.includes("?") ? "&" : "?"}m=${x}`;
  const tz = ws.timezone;
  const now = DateTime.now().setZone(tz);
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? DateTime.fromISO(`${sp.m}-01`, { zone: tz }) : now.startOf("month");
  const gridStart = month.startOf("month").startOf("week");
  const gridEnd = month.endOf("month").endOf("week");
  const { posts, planned } = await calendarItems(ws.id, gridStart.toJSDate(), gridEnd.plus({ milliseconds: 1 }).toJSDate());
  type Item = { key: string; at: DateTime; label: string; status: string; href?: string; mock?: boolean };
  const items: Item[] = [
    ...posts.map((p) => ({ key: p.id, at: DateTime.fromJSDate(new Date(p.scheduled_at), { zone: tz }), label: p.caption.slice(0, 60), status: p.status, href: `/posts/${p.id}`, mock: p.is_mock })),
    ...planned.map((o) => ({ key: o.id, at: DateTime.fromJSDate(new Date(o.scheduled_at), { zone: tz }), label: `${o.campaign_name} (content not prepared yet)`, status: o.state === "PLANNED" || o.state === "PREPARING" ? "PLANNED" : o.state })),
  ].sort((a, b) => +a.at - +b.at);
  const byDay = new Map<string, Item[]>();
  for (const it of items) byDay.set(it.at.toISODate()!, [...(byDay.get(it.at.toISODate()!) ?? []), it]);
  const days: DateTime[] = [];
  for (let d = gridStart; d <= gridEnd; d = d.plus({ days: 1 })) days.push(d);
  const tone = (s: string) => (POST_STATUS[s]?.tone ?? (s === "PLANNED" ? "muted" : "warn"));
  const prev = month.minus({ months: 1 }).toFormat("yyyy-MM");
  const next = month.plus({ months: 1 }).toFormat("yyyy-MM");
  const note = `Times shown in ${tz}. Campaign slots appear before their content is prepared (about 36 hours ahead).`, move = <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" aria-label="Previous month"><Link href={to(prev)}><ChevronLeft size={18} /></Link></Button>
          <span className="min-w-[104px] text-center font-bold">{month.toFormat("LLLL yyyy")}</span>
          <Button asChild size="sm" aria-label="Next month"><Link href={to(next)}><ChevronRight size={18} /></Link></Button>
          <Button asChild size="sm" variant="ghost"><Link href={base}>Today</Link></Button>
        </div>;
  return (
    <>
      {head ? <PageHeader title="Calendar" subtitle={note} action={move} /> : <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted">{note}</p>{move}</div>}
      <Card className="hidden p-0 md:block sm:p-0">
        <div className="grid grid-cols-7 border-b border-line text-center text-xs font-semibold text-muted">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-2">{d}</div>)}</div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const list = byDay.get(d.toISODate()!) ?? [];
            const inMonth = d.month === month.month;
            return (
              <div key={d.toISODate()} className={cn("min-h-[118px] border-b border-r border-line p-1.5", !inMonth && "bg-black/20 opacity-60")}>
                <p className={cn("mb-1 text-xs font-semibold", d.hasSame(now, "day") && "inline-grid size-6 place-items-center rounded-full bg-ember text-black")}>{d.day}</p>
                <ul className="space-y-1">
                  {list.slice(0, 4).map((it) => {
                    const inner = <span className={cn("block truncate rounded-[6px] border px-1.5 py-0.5 text-[11px]", BORDER[tone(it.status)] ?? "border-line")} title={`${it.at.toFormat("HH:mm")} · ${POST_STATUS[it.status]?.label ?? it.status} · ${it.label}`}><b>{it.at.toFormat("HH:mm")}</b> {it.mock ? "[mock] " : ""}{it.label}</span>;
                    return <li key={it.key}>{it.href ? <Link href={it.href} className="hover:brightness-125">{inner}</Link> : inner}</li>;
                  })}
                  {list.length > 4 && <li className="text-[11px] text-muted">+{list.length - 4} more</li>}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>
      <div className="space-y-3 md:hidden">
        {items.filter((i) => i.at.month === month.month).length ? [...byDay.entries()].filter(([d]) => d.startsWith(month.toFormat("yyyy-MM"))).map(([d, list]) => (
          <Card key={d} className="p-3">
            <p className="mb-2 text-sm font-bold">{DateTime.fromISO(d, { zone: tz }).toFormat("cccc d LLL")}</p>
            <ul className="space-y-2">
              {list.map((it) => (
                <li key={it.key}>
                  <Link href={it.href ?? "/campaigns"} className="flex min-h-11 items-center gap-2 rounded-[10px] border border-line p-2 text-sm">
                    <b className="w-12 shrink-0">{it.at.toFormat("HH:mm")}</b><span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {it.status === "PLANNED" ? <Badge>Planned</Badge> : <StatusBadge status={it.status} />}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )) : <Empty title="Nothing this month" />}
      </div>
    </>
  );
}
