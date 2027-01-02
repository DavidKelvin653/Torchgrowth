import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { ViewTabs } from "@/components/view-tabs";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { listenOn, listenView, suggestion } from "@/listen/listen";
import { MissionForm } from "./mission";
import { Listen } from "./listen";

export const metadata = { title: "Listening" };
const VIEWS = [["", "Today"], ["places", "Places"], ["results", "Results"], ["mission", "Mission"]] as const;

export default async function ListenPage({ searchParams }: { searchParams: Promise<{ view?: string; m?: string; new?: string }> }) {
  const { ws } = await requireWs(); if (!(await listenOn())) redirect("/"); const p = await searchParams, v = await listenView(ws, p.m ?? null), fresh = !v.mission || p.new === "1", view = VIEWS.some(([k]) => k === p.view) ? p.view! : "", can = { edit: atLeast(ws.role, "editor"), decide: atLeast(ws.role, "manager") }, tip = fresh ? await suggestion(ws) : null;
  return <div className="max-w-3xl"><PageHeader title="Listening" subtitle="What people say about your subject, ranked, with an answer prepared for your yes. Nothing is posted by itself." />
    {fresh ? (can.edit ? <MissionForm key="new" tip={tip!} first={!v.mission} /> : <p className="mt-6 text-muted">There is no mission yet.</p>) : <><ViewTabs label="Listening views" base="/listen" tabs={VIEWS} view={view} query={v.missions[0]!.id === v.mission!.id ? undefined : { m: v.mission!.id }} /><Listen key={v.mission!.id} v={v} view={view} can={can} today={new Date().toLocaleDateString("en-CA", { timeZone: ws.timezone })} /></>}
  </div>;
}
