import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { ViewTabs } from "@/components/view-tabs";
import { requireWs } from "@/lib/page";
import { studiosOn } from "@/domain/studios";
import { careerRow, load } from "@/career/store";
import { flags, handoffs, network, queue } from "@/network/network";
import { Check } from "./check";
import { groupsFor } from "@/network/groups";
import { given, skillsFor } from "@/network/reviews";
import { Groups } from "./groups";
import { SkillsView } from "./skills";
import { soonMeetings } from "@/network/meetings";
import { Soon } from "./soon";
import { Helpers } from "./helpers";
import { Network } from "./network";

type Tab = [string, string];
export const metadata = { title: "Member network" };

export default async function NetworkPage({ searchParams }: { searchParams: Promise<{ view?: string; g?: string }> }) {
  const { user, ws } = await requireWs(), runs = user.role === "owner", [on, f] = await Promise.all([studiosOn(), flags()]); if (!on || !(f.members || f.helpers)) redirect("/");
  const sp = await searchParams, net = f.members ? await network(user.id) : null, asked = net?.intros.filter((i) => !i.mine && i.state === "asked" && i.live).length ?? 0;
  const tabs: Tab[] = [...(net ? (net.me ? ([["", "Find"], ["mine", "My requests"], ["people", asked ? `Introductions (${asked})` : "Introductions"], ...(f.groups ? [["groups", "Groups"]] : []), ...(f.reviews ? [["skills", "Skills"]] : []), ["me", "About me"]] as Tab[]) : ([["", "Join"]] as Tab[])) : []), ...(f.helpers ? ([["help", "Help elsewhere"]] as Tab[]) : []), ...(net && runs ? ([["check", "Check"]] as Tab[]) : [])];
  const want = sp.view ?? "", view = tabs.some(([k]) => k === want) ? want : tabs[0]![0], career = net && !net.me ? await careerRow(user.id) : null, mine = career ? await load(user.id, net!.today) : null;
  return <div className="max-w-3xl"><PageHeader title="Member network" subtitle="People on Torch who look for work, help or somebody to work with." /><ViewTabs label="Network views" base="/network" tabs={tabs} view={view} />{net?.me && f.events && <Soon x={await soonMeetings(user.id, ws.timezone)} />}<div className="mt-8">
    {view === "groups" ? <Groups {...await groupsFor(net!.me!, sp.g ?? null, f.events)} events={f.events} tz={ws.timezone} blocked={Boolean(net!.me!.suspended_at)} /> : view === "skills" ? <SkillsView x={await skillsFor(net!.me!)} own={net!.me!.skills} given={await given(net!.me!.id)} /> : view === "check" ? <Check q={await queue()} /> : view === "help" ? <Helpers had={await handoffs(user.id)} /> : <Network net={net!} view={view} from={mine ? { name: mine.career.profile.name, headline: mine.career.profile.headline, place: mine.career.place ?? "", skills: mine.skills.filter((s) => s.level === "can").map((s) => s.name).slice(0, 20) } : null} />}
  </div></div>;
}
