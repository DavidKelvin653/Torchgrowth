import { PageHeader } from "@/components/ui";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { Share } from "./share";

export const metadata = { title: "Share with Torch" };

/** Something shared from another app, shown first. Nothing leaves the phone until the person says so. */
export default async function SharePage({ searchParams }: { searchParams: Promise<{ in?: string }> }) {
  const { ws } = await requireWs(), came = Boolean((await searchParams).in);
  return <><PageHeader title="Share with Torch" subtitle="Look at it first. Nothing has been sent." /><Share came={came} canSave={atLeast(ws.role, "editor")} /></>;
}
