import Link from "next/link";
import { Bookmark, Save, Sparkles, Target, Users } from "lucide-react";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { country, overview } from "@/ads/ads";
import { who, type Audience } from "@/ads/rules";
import { segmentIdeas } from "@/growth/targets";
import { Panel, Screen } from "@/components/screen";
import { Button, Empty } from "@/components/ui";
import { SavedAudiences } from "../promote/shared";
import { Build } from "./build";

export const metadata = { title: "Targeting Assistant" };
export default async function TargetingPage({ searchParams }: { searchParams: Promise<{ tab?: string; a?: string; s?: string }> }) {
  const { ws } = await requireWs(), sp = await searchParams, edit = atLeast(ws.role, "editor"), tab = ["suggestions", "saved"].includes(sp.tab ?? "") ? sp.tab! : "", home = country(ws.timezone), [o, ideas] = await Promise.all([overview(ws), segmentIdeas(ws, home)]);
  const tabs = [{ key: "", label: "Build audience", icon: Users, href: "/targeting" }, { key: "suggestions", label: "Suggestions", icon: Sparkles, href: "/targeting?tab=suggestions" }, { key: "saved", label: "Saved", icon: Bookmark, href: "/targeting?tab=saved" }];
  const head = { icon: Target, title: "Targeting Assistant", sub: "Build the right audience for better results.", tabs, on: tab }, fresh: Audience = { key: "a", name: "", countries: [home], places: [], ageMin: 25, ageMax: 55, gender: "all", interests: [], exclusions: [] };
  if (tab === "saved") return <Screen {...head}><Panel title="Saved audiences" sub="Choose one of these when you create a campaign."><SavedAudiences list={o.audiences.map((a) => ({ id: a.id, name: a.name, text: who(a.data) }))} edit={edit} open="/targeting?a=" /></Panel></Screen>;
  if (tab) return <Screen {...head}>{ideas.length ? <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{ideas.map((s, i) => <li key={i} className="card flex flex-col p-5"><Target size={28} strokeWidth={1.7} aria-hidden className="text-ember-2" /><h2 className="mt-3 text-lg font-bold">{s.title}</h2><p className="mt-1 text-sm">{s.text}</p><p className="mt-2 flex-1 text-sm text-muted">{s.why}</p>{edit && <Button asChild className="mt-4 w-fit"><Link href={`/targeting?s=${i}`} aria-label={`Use ${s.title}`}>Use</Link></Button>}</li>)}</ul> : <Panel><Empty title="Nothing to suggest yet">Add a product, or describe your customers under <Link href="/brand" className="text-ember underline underline-offset-2">Brand</Link>.</Empty></Panel>}</Screen>;
  const pick = sp.a ? o.audiences.find((a) => a.id === sp.a)?.data : sp.s ? ideas[Number(sp.s)]?.data : undefined, start = pick ?? fresh;
  return <Screen {...head} action={edit && <Button type="submit" form="audience" variant="primary" size="lg"><Save size={19} aria-hidden /> Save audience</Button>}><Build key={`${sp.a ?? ""}${sp.s ?? ""}`} start={start} home={home} meta={o.setup.accounts.length > 0 && o.setup.configured} segments={ideas} edit={edit} ng={home === "NG" || start.countries.includes("NG")} /></Screen>;
}
