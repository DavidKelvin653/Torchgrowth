import Link from "next/link";
import type { Row } from "@/growth/screens";
import { Brand, Pill, Thumb } from "@/components/screen";
import { Kebab, type Item } from "@/components/kebab";

/** Today, 10:24 or Yesterday, 16:16 or 3 Dec. */
export function when(d: Date, tz: string, now = new Date()): string {
  const day = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(x), time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d), is = day(d);
  return is === day(now) ? `Today, ${time}` : is === day(new Date(now.getTime() - 864e5)) ? `Yesterday, ${time}` : new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", ...(is.slice(0, 4) === day(now).slice(0, 4) ? {} : { year: "numeric" }) }).format(d);
}
export function menuOf(r: Row, edit: boolean): Item[] {
  if (!edit) return [{ label: "Open", href: r.href }];
  return [{ label: r.state === "draft" && r.kind === "ad" ? "Edit" : "Open", href: r.href }, { label: r.goal ? "Change the goal" : "Set a goal", href: `/campaigns?goal=${r.kind}:${r.id}` },
    ...(r.kind === "ad" ? [{ label: "Duplicate", path: "/api/promote", body: { op: "copy", id: r.id }, then: "/promote/{id}" }] : []),
    ...(r.state === "running" ? [r.kind === "ad" ? { label: "Pause", path: "/api/promote", body: { op: "pause", id: r.id } } : { label: "Pause", path: `/api/campaigns/${r.id}/pause` }] : [])];
}
export function Platforms({ r, size = 24 }: { r: Row; size?: number }) { return r.platforms.length ? <span className="inline-flex gap-2.5">{r.platforms.map((m) => <Brand key={m} name={m} size={size} />)}</span> : <span className="text-sm text-muted">{r.practice ? "Practice" : "Other"}</span>; }
const n = (x: number | null) => (x === null ? "—" : x.toLocaleString("en-GB"));
export function CampaignTable({ rows, tz, edit }: { rows: Row[]; tz: string; edit: boolean }) {
  return <div className="relative -mx-1 overflow-x-auto"><table className="rows min-w-[860px]"><thead><tr className="!border-t-line"><th>Campaign</th><th>Platform</th><th>Status</th><th>Reach</th><th>Leads</th><th>Sales</th><th>ROAS</th><th>Last Activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
    <tbody>{rows.map((r) => <tr key={`${r.kind}${r.id}`}><td><Link href={r.href} className="flex items-center gap-3 font-medium hover:text-ember"><Thumb asset={r.asset} name={r.name} className="h-9 w-20 shrink-0 rounded-[6px]" /><span className="max-w-64 truncate" title={r.name}>{r.name}{r.practice && <span className="block text-xs font-normal text-warn">Practice</span>}</span></Link></td><td><Platforms r={r} /></td><td><Pill state={r.state} /></td><td className="tabular-nums">{n(r.reach)}</td><td className="tabular-nums">{n(r.leads)}</td><td className="tabular-nums">{n(r.sales)}</td><td className={r.roas === null ? "text-muted" : r.roas >= 1 ? "font-semibold text-ok" : "font-semibold text-warn"}>{r.roas === null ? "—" : `${r.roas.toFixed(2)}x`}</td><td>{when(r.last, tz)}</td><td className="!py-1 text-right"><Kebab name={r.name} items={menuOf(r, edit)} /></td></tr>)}</tbody></table></div>;
}
