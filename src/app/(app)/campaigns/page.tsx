import Link from "next/link";
import { CalendarClock, FileText, History, Layers, LayoutGrid, Megaphone, Plus, Rocket, Sparkles } from "lucide-react";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { q } from "@/lib/db";
import { listProposals } from "@/domain/proposals";
import { agentName } from "@/lib/proposal-view";
import { campaignRows, type Row } from "@/growth/screens";
import { MEASURES } from "@/growth/measures";
import { Button, Empty } from "@/components/ui";
import { Kebab } from "@/components/kebab";
import { Meter, Panel, Pill, Screen, Thumb, ViewAll } from "@/components/screen";
import { GoalForm, Ideas, type Idea } from "./ideas";
import { CampaignTable, Platforms, menuOf } from "./rows";
import { PLANS } from "./templates";

export const metadata = { title: "AI Campaigns" };
const TABS = [{ key: "", label: "Campaigns", icon: Layers, href: "/campaigns" }, { key: "drafts", label: "Drafts", icon: FileText, href: "/campaigns?tab=drafts" }, { key: "templates", label: "Templates", icon: LayoutGrid, href: "/campaigns?tab=templates" }, { key: "history", label: "History", icon: History, href: "/campaigns?tab=history" }];

function CampaignCard({ r, edit }: { r: Row; edit: boolean }) {
  const pct = r.goal ? (r.goal.done / r.goal.target) * 100 : 0, n = (x: number) => x.toLocaleString("en-GB");
  return <li className="card flex min-w-0 flex-col overflow-hidden"><div className="relative"><Link href={r.href} tabIndex={-1} aria-hidden><Thumb asset={r.asset} name={r.name} className="aspect-[2.45] w-full text-5xl" /></Link><span className="absolute right-3 top-3"><Pill state={r.state} /></span></div>
    <div className="flex flex-1 flex-col p-3 sm:p-4"><div className="flex items-start gap-1"><div className="min-w-0 flex-1"><h2 className="truncate text-lg font-bold"><Link href={r.href} className="hover:text-ember">{r.name}</Link></h2><p className="truncate text-sm text-fg/80">{r.about}</p></div><Kebab name={r.name} items={menuOf(r, edit)} className="-mr-2" /></div>
      <div className="mt-2 flex items-center gap-3 text-sm"><Platforms r={r} size={25} /><span className="border-l border-line pl-3">{r.practice ? "Invented numbers" : r.platforms.length === 1 ? "1 platform" : `${r.platforms.length || 1} platforms`}</span></div>
      <div className="mt-3 border-t border-line pt-2.5">{r.goal ? <><p className="mb-2 flex flex-wrap justify-between gap-x-3 text-sm"><span>Goal: {n(r.goal.target)} {MEASURES[r.goal.measure]}</span><span className="tabular-nums">{n(r.goal.done)} ({pct.toFixed(1)}%)</span></p><Meter value={pct} label={`Goal of ${r.name}`} /></> : <><p className="mb-2 flex justify-between gap-3 text-sm"><span>No goal yet</span>{edit && <Link href={`/campaigns?goal=${r.kind}:${r.id}`} className="text-ember">Set a goal</Link>}</p><Meter value={0} label={`Goal of ${r.name}`} /></>}</div></div></li>;
}
/** Proposals that agents and the radar found in the records, then products nobody has advertised yet. */
async function ideas(ws: { id: string }): Promise<Idea[]> {
  const [open, products, posts] = await Promise.all([listProposals(ws.id),
    q<{ id: string; name: string; asset: string | null }>(`SELECT p.id, p.name, p.cover_asset_id asset FROM products p WHERE p.workspace_id=$1 AND p.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM ad_campaigns a WHERE a.workspace_id=p.workspace_id AND a.product_id=p.id) ORDER BY p.updated_at DESC LIMIT 4`, [ws.id]),
    q<{ id: string; caption: string; n: string; asset: string | null }>(`SELECT p.post_id id, r.caption, COALESCE(m.members_reached, m.impressions, m.views)::text n, CASE WHEN a.kind IN ('image','rendered_image') THEN a.id END asset FROM publications p JOIN post_revisions r ON r.id=p.revision_id LEFT JOIN assets a ON a.id=r.media_asset_id JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=p.post_id ORDER BY captured_at DESC LIMIT 1) m ON true WHERE p.workspace_id=$1 AND p.provider='facebook' AND NOT p.is_mock AND p.accepted_at > now() - interval '30 days' AND COALESCE(m.members_reached, m.impressions, m.views) > 0 ORDER BY COALESCE(m.members_reached, m.impressions, m.views) DESC LIMIT 1`, [ws.id])]);
  return [...open.map((p): Idea => ({ id: p.id, title: p.title, text: p.discovered, asset: null, chip: p.evidence[0] ? `${p.evidence[0].label}: ${p.evidence[0].value}`.slice(0, 60) : `Score ${Math.round(Number(p.rank))} of 100`, second: p.risk_class === "low" ? "Low risk" : p.risk_class === "medium" ? "Some risk" : "High risk", details: [["What Torch prepared", p.prepared], ["Why", p.why], ["What it can bring", p.impact], ["What it needs", p.resources], ["Risks", p.risks], ["Found by", agentName(p.agent)], ...p.evidence.map((e): [string, string] => [e.label, `${e.value} (${e.source})`])] })),
    ...posts.map((p): Idea => ({ id: null, title: "Push your best post", text: p.caption, asset: p.asset, chip: `${Number(p.n).toLocaleString("en-GB")} people reached`, second: "You approve the cost", href: `/promote?view=new&post=${p.id}`, details: [["Why", "It reached more people than your other Facebook posts of the last 30 days."], ["What happens", "Torch prepares an ad from this post. You choose how much it may cost. Nothing is spent before your yes."]] })),
    ...products.map((p): Idea => ({ id: null, title: `Advertise ${p.name}`, text: "It is on sale, and no ad has shown it yet.", asset: p.asset, chip: "Not advertised yet", second: "You approve the cost", href: `/promote?view=new&product=${p.id}`, details: [["What happens", "Torch writes two ads from the facts you approved and makes the pictures. You choose how much it may cost."], ["What it can bring", "Torch has no numbers for this product yet, so it does not promise any."]] }))];
}

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ tab?: string; goal?: string; all?: string }> }) {
  const { ws } = await requireWs(), p = await searchParams, tab = ["drafts", "templates", "history", "new"].includes(p.tab ?? "") ? p.tab! : "", edit = atLeast(ws.role, "editor"), rows = await campaignRows(ws, null);
  const head = { icon: Rocket, title: "AI Campaigns", sub: "Create campaigns with Torch. Get ideas, pictures, texts and audiences in minutes.", tabs: TABS, on: tab, action: edit ? <Button asChild variant="primary" size="lg"><Link href="/campaigns?tab=new"><Plus size={22} aria-hidden /> New campaign</Link></Button> : undefined };
  const [gk, gid] = (p.goal ?? "").split(":"), forGoal = rows.find((r) => r.kind === gk && r.id === gid), ORDER = { running: 0, paused: 1, draft: 2, done: 3, ended: 3 }, live = rows.filter((r) => r.state !== "ended").sort((a, b) => ORDER[a.state] - ORDER[b.state]), list = tab === "drafts" ? rows.filter((r) => r.state === "draft") : live, none = <Empty title={tab === "drafts" ? "No drafts" : "No campaigns yet"}>{edit ? "Tap New campaign, or use an idea below." : "Your team has not made one yet."}</Empty>;
  if (tab === "new" && edit) return <Screen {...head}><div className="grid gap-4 md:grid-cols-2">{([["/promote?view=new", Megaphone, "Paid ads", "Choose a product and how much it may cost. Torch writes the ads and makes the pictures. Nothing is spent before the owner says yes."], ["/campaigns/new", CalendarClock, "Posts that go out by themselves", "Choose the days and the time. Torch writes a post from your approved facts for each of them. It costs nothing."]] as const).map(([href, I, t, d]) => <Link key={href} href={href} className="card flex items-start gap-4 p-5 hover:border-ember/60"><I size={40} strokeWidth={1.6} className="screen-icon shrink-0" aria-hidden /><span><b className="text-lg">{t}</b><span className="mt-1 block text-sm text-fg/80">{d}</span></span></Link>)}</div></Screen>;
  if (tab === "templates") return <Screen {...head}><ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{PLANS.map((t) => <li key={t.key} className="card flex flex-col p-5"><t.icon size={34} strokeWidth={1.6} className="screen-icon" aria-hidden /><h2 className="mt-3 text-lg font-bold">{t.name}</h2><p className="mt-1 flex-1 text-sm text-fg/80">{t.about}</p><p className="mt-3 text-sm text-muted">{t.when}</p>{edit && <Button asChild variant="primary" className="mt-4 self-start"><Link href={`/campaigns/new?t=${t.key}`}>Use template</Link></Button>}</li>)}</ul></Screen>;
  if (tab === "history") { const old = rows.filter((r) => r.state === "ended"); return <Screen {...head}><Panel title="Finished campaigns" sub="Numbers from the first to the last day.">{old.length ? <CampaignTable rows={old} tz={ws.timezone} edit={false} /> : <p className="text-muted">No campaign has ended yet.</p>}</Panel></Screen>; }
  const found = tab === "" ? await ideas(ws) : [], shown = p.all ? found : found.slice(0, 3);
  return <Screen {...head}>{forGoal && edit && <GoalForm key={forGoal.id} kind={forGoal.kind} id={forGoal.id} name={forGoal.name} now={forGoal.goal} />}
    {list.length ? <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{list.map((r) => <CampaignCard key={`${r.kind}${r.id}`} r={r} edit={edit} />)}</ul> : none}
    {tab === "" && <Panel icon={<Sparkles size={30} aria-hidden />} title={<>AI Recommendations <span className="font-normal">(Queue)</span></>} sub="Ideas that Torch found in your own records." right={found.length > 3 && !p.all ? <ViewAll href="/campaigns?all=1">Review All ({found.length})</ViewAll> : undefined}>{shown.length ? <Ideas items={shown} edit={edit} /> : <p className="text-sm text-muted">No idea right now. Torch looks at your records every six hours.</p>}</Panel>}</Screen>;
}
