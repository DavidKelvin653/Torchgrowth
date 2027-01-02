import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { ViewTabs } from "@/components/view-tabs";
import { q, q1 } from "@/lib/db";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { currentStudio } from "@/domain/studios";
import { view } from "@/career/store";
import { checkedFor, flags } from "@/network/network";
import { Benefits } from "./benefits";
import { Cvs } from "./cv";
import { Jobs } from "./jobs";
import { People } from "./people";
import { Posts } from "./posts";
import { Practice } from "./practice";
import { Share } from "./share";
import { Find, Start } from "./start";
import { Today } from "./today";
import { You } from "./you";

const VIEWS = [["", "Today"], ["you", "You"], ["cv", "CV"], ["jobs", "Jobs"], ["posts", "Posts"], ["people", "People"], ["practice", "Practice"], ["share", "Share"]] as const;
export const metadata = { title: "Your career" };

/** One person's own job search and professional record. It is read by the signed-in person alone, never by the business on top of the page. */
export default async function Career({ searchParams }: { searchParams: Promise<{ view?: string; j?: string; talk?: string }> }) {
  const { ws, user } = await requireWs(), { on } = await currentStudio(user.id); if (!on) redirect("/");
  const sp = await searchParams, v = sp.view ?? "", me = await view(user.id, ws.timezone), note = "Only you can see this. Nobody in your business can, not even the owner.";
  if (!me) return <div className="max-w-3xl"><PageHeader title="Your career" subtitle={note} /><Start /></div>;
  const owner = atLeast(ws.role, "owner");
  return <div className="max-w-3xl"><PageHeader title="Your career" subtitle={note} />
    <ViewTabs label="Career views" base="/career" tabs={VIEWS} view={v} />
    <div className="mt-8">
      {v === "find" ? <Find me={me} /> : v === "you" ? <You me={me} /> : v === "cv" ? <Cvs me={me} /> : v === "jobs" ? <Jobs key={sp.j ?? ""} me={me} open={sp.j ?? null} /> : v === "people" ? <People me={me} network={(await flags()).members} /> : v === "share" ? <Share me={me} seen={(await checkedFor(user.id)).length > 0} /> : v === "benefits" ? <Benefits me={me} network={await flags()} />
        : v === "posts" ? <Posts me={me} brand={ws.name} accounts={atLeast(ws.role, "editor") ? await q<{ id: string; name: string }>(`SELECT id, display_name "name" FROM social_connections WHERE workspace_id=$1 AND provider IN ('linkedin','mock') AND status='ACTIVE' ORDER BY created_at LIMIT 10`, [ws.id]) : []} />
        : v === "practice" ? <Practice key={sp.j ?? ""} me={me} job={sp.j ?? null} talk={sp.talk === "1"} coach={owner ? ((await q1(`SELECT 1 FROM ai_providers WHERE enabled AND workspace_id=$1 LIMIT 1`, [ws.id])) ? "ready" : "no-ai") : "not-owner"} /> : <Today me={me} />}
    </div></div>;
}
