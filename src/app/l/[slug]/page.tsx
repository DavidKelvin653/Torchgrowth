import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { publicLaunch } from "@/domain/launches";
import { Countdown, SignupForm } from "./signup";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const l = await publicLaunch((await params).slug);
  return l ? { title: `${l.headline} · ${l.brand}`, description: l.summary.slice(0, 160), robots: { index: true } } : { title: "Not found", robots: { index: false } };
}

export default async function LaunchPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ src?: string; ref?: string }> }) {
  const l = await publicLaunch((await params).slug);
  if (!l) notFound();
  const sp = await searchParams;
  const tz = (await import("@/lib/db")).q1;
  const ws = await tz<{ timezone: string }>(`SELECT timezone FROM workspaces WHERE id=$1`, [l.workspace_id]);
  const when = DateTime.fromJSDate(l.launch_at, { zone: ws?.timezone ?? "UTC" });
  const live = l.launch_at.getTime() <= Date.now() || l.status === "launched";
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-5 py-10">
      <p className="text-sm font-semibold uppercase tracking-wide text-ember">{l.brand}</p>
      <h1 className="text-3xl font-bold leading-tight sm:text-4xl">{l.headline}</h1>
      {l.summary && <p className="text-lg text-muted">{l.summary}</p>}
      {l.approved_facts.length > 0 && <ul className="list-disc space-y-1 pl-5">{l.approved_facts.slice(0, 5).map((f) => <li key={f}>{f}</li>)}</ul>}
      <div className="rounded-[16px] border border-line bg-elevated p-4">
        <p className="text-sm text-muted">{live ? "Launched" : "Launching"} {when.toFormat("cccc d LLLL yyyy, HH:mm")} ({when.zoneName})</p>
        {!live && <Countdown at={l.launch_at.toISOString()} />}
      </div>
      <SignupForm slug={l.slug} collectName={l.collect_name} beta={l.beta_enabled} consentText={l.consent_text} privacyUrl={l.privacy_url!} source={sp.src?.slice(0, 40)} referral={sp.ref?.slice(0, 20)} live={live} />
      <p className="text-xs text-muted">Your e-mail is used only for this launch by {l.brand}. It is never sold or shared, and you can remove yourself at any time with the link you get after joining.</p>
    </main>
  );
}
