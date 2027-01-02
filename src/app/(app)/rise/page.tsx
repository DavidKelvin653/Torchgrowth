import { redirect } from "next/navigation";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { studiosOn } from "@/domain/studios";
import { brief, focusNow } from "@/rise/brief";
import { coachView } from "@/rise/coach";
import { riseView } from "@/rise/routine";
import { entries } from "@/rise/say";
import { Rise } from "./rise";

export const metadata = { title: "TorchRise" };

/** The morning briefing, on demand or after an alarm. It is read fresh each time and works as plain text, without sound, a phone message or a model. */
export default async function RisePage({ searchParams }: { searchParams: Promise<{ o?: string; talk?: string }> }) {
  const { ws, user, workspaces } = await requireWs(); if (!(await studiosOn())) redirect("/");
  const view = await riseView(user.id), { o, talk } = await searchParams, mine = view.routine?.workspaceId === ws.id;
  const [b, focus, notes, coach] = await Promise.all([brief(ws, user.id, mine ? view.routine!.topics : undefined), focusNow(ws, user.id), entries(ws, user.id), coachView(ws, user.id)]);
  return <Rise key={o ?? ""} talk={Boolean(talk)} brief={b} view={view} focus={focus} notes={notes} coach={coach} came={view.recent.find((x) => x.id === o) ?? null} brands={Object.fromEntries(workspaces.map((w) => [w.id, w.name]))} tz={ws.timezone} canWrite={atLeast(ws.role, "editor")} />;
}
