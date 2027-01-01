import Link from "next/link";
import { Rocket } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { getLaunch, launchReport, listLaunches, listMilestones, MILESTONE_LABEL } from "@/domain/launches";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { DeleteSignup, LaunchSettings, MilestoneActions, NewLaunch, PlanButton } from "./forms";

export const metadata = { title: "Launches" };

export default async function Launches({ searchParams }: { searchParams: Promise<{ l?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const launches = await listLaunches(ws.id);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND (approved_description <> '' OR cardinality(approved_facts) > 0) ORDER BY name`, [ws.id]);
  const sel = sp.l && launches.some((l) => l.id === sp.l) ? sp.l : null;
  const [launch, report, milestones, signups, conns] = sel ? await Promise.all([
    getLaunch(ws.id, sel), launchReport(ws.id, sel, ws.timezone), listMilestones(ws.id, sel),
    q<{ id: string; email: string; name: string | null; wants_beta: boolean; source: string | null; referred: boolean; created_at: Date }>(`SELECT id, email, name, wants_beta, source, referred_by IS NOT NULL referred, created_at FROM launch_signups WHERE workspace_id=$1 AND launch_id=$2 ORDER BY created_at DESC LIMIT 100`, [ws.id, sel]),
    q<{ id: string; name: string }>(`SELECT id, COALESCE(display_name, provider) || ' (' || provider || ')' AS name FROM social_connections WHERE workspace_id=$1 AND status='ACTIVE' AND provider IN ('linkedin','facebook','mock') ORDER BY provider`, [ws.id]),
  ]) : [null, null, [], [], []];
  return (
    <>
      <PageHeader title="Launches" subtitle="Pre-launch campaigns: a waiting-list page with consent-based sign-ups and referral links, a dated launch schedule of drafts built from your approved product facts, and a launch report. Nothing is posted without your approval." />
      <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card><CardTitle icon={<Rocket size={20} />} title="New launch" />{products.length ? <NewLaunch products={products} tz={ws.timezone} /> : <Empty title="Add a product first">A launch uses only a product&apos;s approved description and facts. <Link className="underline" href="/library">Products &amp; Media</Link></Empty>}</Card>
          <Card><CardTitle title="Your launches" />
            {launches.length ? <ul className="space-y-1.5">{launches.map((l) => (
              <li key={l.id}><Link href={`/launches?l=${l.id}`} className={`block rounded-[10px] border p-2.5 text-sm hover:border-ember/50 ${l.id === sel ? "border-ember/60 bg-elevated" : "border-line"}`}>
                <span className="block truncate font-semibold">{l.name}</span>
                <span className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-muted"><Badge tone={l.published ? "ok" : undefined}>{l.published ? "page live" : "page off"}</Badge>{l.product_name} · {fmtDate(l.launch_at, ws.timezone, false)} · {l.signups} sign-ups</span>
              </Link></li>))}</ul> : <Empty title="No launches yet">Create one to get a waiting-list page and a launch schedule.</Empty>}
          </Card>
        </div>
        {launch && report ? (
          <div className="min-w-0 space-y-4">
            <Card>
              <CardTitle title={launch.name} subtitle={`Launch ${fmtDate(launch.launch_at, ws.timezone)} · ${launch.objective}`} />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[["Sign-ups", report.signups], ["Beta testers", report.betaTesters], ["Via referral", report.referredSignups], ["Landing clicks", report.landingClicks]].map(([k, v]) => (
                <div key={k} className="rounded-[12px] border border-line p-3"><p className="text-xs text-muted">{k}</p><p className="tile-figure font-bold tabular-nums">{v}</p></div>))}</div>
              <p className="mt-2 text-xs text-muted">Click → sign-up rate: {report.clickToSignupRate === null ? "no tracked clicks yet" : `${(report.clickToSignupRate * 100).toFixed(1)}%`} · Launch posts: {report.posts.drafted} drafted, {report.posts.published} published, {report.posts.exposure} exposure, {report.posts.engagements} engagements. {report.note}</p>
              {report.bySource.length > 0 && <p className="mt-2 text-sm">Sources: {report.bySource.map((s) => `${s.source} ${s.n}`).join(" · ")}</p>}
              {report.topReferrers.length > 0 && <p className="mt-1 text-sm">Top referrers: {report.topReferrers.map((r) => `${r.who} (${r.n})`).join(" · ")}</p>}
            </Card>
            <Card><CardTitle title="Waiting-list page" subtitle={report.launch.url} /><LaunchSettings launch={{ id: launch.id, slug: launch.slug, headline: launch.headline, summary: launch.summary, consentText: launch.consent_text, privacyUrl: launch.privacy_url ?? "", published: launch.published, betaEnabled: launch.beta_enabled, collectName: launch.collect_name, status: launch.status }} url={report.launch.url} /></Card>
            <Card>
              <CardTitle title="Launch schedule" subtitle="Teaser, announcement, beta recruitment, feature demos (one per approved fact), countdown, launch day and follow-up. Each has its own tracked link to the page." />
              <PlanButton id={launch.id} has={milestones.length > 0} />
              {milestones.length > 0 && <ul className="mt-3 space-y-2">{milestones.map((m) => (
                <li key={m.id} className="rounded-[12px] border border-line p-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2"><b>{m.title}</b><Badge tone={m.status === "drafted" ? "ok" : undefined}>{m.status}</Badge><span className="text-xs text-muted">{fmtDate(m.due_at, ws.timezone)} · {m.clicks} clicks{m.code ? ` · /r/${m.code}` : ""}</span></p>
                  <p className="mt-1 break-words text-muted">{m.caption}</p>
                  {m.post_ids.length > 0 && <p className="mt-1 text-xs">Drafts: {m.post_ids.map((p, k) => <Link key={p} className="mr-2 text-ember underline" href={`/posts/${p}`}>post {k + 1}</Link>)}</p>}
                  {m.kind === "feature_demo" && <p className="mt-1 text-xs text-muted">Tip: pair it with a screen recording or a <Link className="underline" href="/commercial">Commercial Studio</Link> app demo.</p>}
                  {m.status !== "skipped" && <MilestoneActions id={m.id} connections={conns} planned={m.status === "planned"} label={MILESTONE_LABEL[m.kind]} />}
                </li>))}</ul>}
            </Card>
            <Card>
              <CardTitle title="Sign-ups" subtitle="Given with explicit consent. Torch does not e-mail them; export the list to your own e-mail tool and honour removals." />
              {signups.length ? <>
                <a className="text-sm text-ember underline" href={`/api/launches/${launch.id}/signups`}>Download CSV</a>
                <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm"><thead className="text-xs text-muted"><tr><th className="py-1">E-mail</th><th>Beta</th><th>Source</th><th>Joined</th><th /></tr></thead>
                  <tbody className="divide-y divide-line">{signups.map((s) => <tr key={s.id}><td className="py-1 break-all">{s.email}{s.name ? ` (${s.name})` : ""}</td><td>{s.wants_beta ? "yes" : ""}</td><td>{s.referred ? "referral" : s.source ?? "direct"}</td><td>{fmtDate(s.created_at, ws.timezone)}</td><td><DeleteSignup id={s.id} /></td></tr>)}</tbody></table></div>
              </> : <Empty title="No sign-ups yet">{launch.published ? "Share the page or the milestone links." : "Publish the page to start collecting sign-ups."}</Empty>}
            </Card>
          </div>
        ) : <Card className="hidden h-fit xl:block"><Empty title="Choose or create a launch">Its page, schedule, sign-ups and report appear here.</Empty></Card>}
      </div>
    </>
  );
}
