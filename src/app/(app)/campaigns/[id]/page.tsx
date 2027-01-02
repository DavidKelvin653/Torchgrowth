import Link from "next/link";
import { notFound } from "next/navigation";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { computeOccurrences, type CampaignRow } from "@/domain/campaigns";
import { Badge, Card, CardTitle, PageHeader, StatusBadge, fmtDate } from "@/components/ui";
import { CampaignControls, OptimizationMode } from "./controls";
import { AutopublishPanel } from "./autopublish";
import { listAuthorizations } from "@/domain/autopublish";
import { optimizerStats } from "@/domain/optimizer";
import { ANGLES } from "@/content/types";

export const metadata = { title: "Campaign" };
const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { ws } = await requireWs();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const c = await q1<CampaignRow & { authorized_at: Date | null }>(`SELECT * FROM campaigns WHERE workspace_id=$1 AND id=$2`, [ws.id, id]);
  if (!c) notFound();
  const conn = (await q1<{ display_name: string | null; provider: string; status: string; external_account_id: string }>(`SELECT display_name, provider, status, external_account_id FROM social_connections WHERE id=$1`, [c.connection_id]))!;
  const prods = await q<{ name: string; purchase_url: string | null; url_confirmed_at: Date | null }>(`SELECT name, purchase_url, url_confirmed_at FROM products WHERE id = ANY($1::uuid[])`, [c.product_ids]);
  const upcoming = computeOccurrences(c, new Date(), new Date(Date.now() + 21 * 864e5)).slice(0, 5);
  const occ = await q<{ id: string; intended_local_date: string; scheduled_at: Date; state: string; reason: string | null; post_id: string | null; post_status: string | null }>(
    `SELECT o.id, o.intended_local_date, o.scheduled_at, o.state, o.reason, o.post_id, p.status AS post_status FROM occurrences o LEFT JOIN posts p ON p.id=o.post_id WHERE o.campaign_id=$1 ORDER BY o.scheduled_at DESC LIMIT 40`, [id]);
  const authorized = c.authorized_policy_version === c.policy_version;
  const allowedAngles = c.angle_rotation.filter((a) => (ANGLES as readonly string[]).includes(a));
  const opt = await optimizerStats(ws.id, allowedAngles.length ? allowedAngles : [...ANGLES]);
  const auths = await listAuthorizations(ws.id, c.id);
  const conns = await q<{ id: string; name: string; provider: string; status: string; confirmed_at: Date | null }>(`SELECT id, COALESCE(display_name, provider) || ' (' || provider || ')' AS name, provider, status, confirmed_at FROM social_connections WHERE workspace_id=$1 AND provider NOT IN ('google_ads','meta_ads') ORDER BY provider`, [ws.id]);
  const autoEvents = await q<{ action: string; actor: string; created_at: Date }>(`SELECT action, actor, created_at FROM audit_events WHERE workspace_id=$1 AND entity_id=$2 AND action LIKE 'autopublish.%' ORDER BY created_at DESC LIMIT 15`, [ws.id, c.id]);
  return (
    <>
      <PageHeader title={c.name} subtitle={c.goal || "Organic recurring campaign"} action={<Badge tone={c.status === "ACTIVE" ? "ok" : c.status === "NEEDS_REAUTHORIZATION" ? "bad" : "warn"}>{c.status.replace("_", " ").toLowerCase()}</Badge>} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardTitle title="Authorized policy" subtitle={`Version ${c.policy_version}${authorized ? ` · authorized ${fmtDate(c.authorized_at, ws.timezone)}` : " · not authorized"}`} />
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-muted">Account</dt><dd className="font-semibold">{conn.display_name} {conn.provider === "mock" && <Badge tone="warn">MOCK</Badge>} <span className="text-xs text-muted">({conn.status.toLowerCase()})</span></dd></div>
              <div><dt className="text-muted">Schedule</dt><dd className="font-semibold">{c.weekdays.length === 7 ? "Every day" : c.weekdays.map((d) => DAYS[d]).join(", ")} at {c.local_time} {c.timezone}</dd></div>
              <div><dt className="text-muted">Dates</dt><dd className="font-semibold">{c.starts_on} → {c.ends_on ?? "ongoing"}</dd></div>
              <div><dt className="text-muted">Approval</dt><dd className="font-semibold">{c.approval_mode === "AUTO" ? "Automatic within this policy" : "Owner approves each post"}</dd></div>
              <div><dt className="text-muted">Limits</dt><dd className="font-semibold">{c.max_daily_posts} post/day for this campaign; account cap {ws.daily_post_cap}/day</dd></div>
              <div><dt className="text-muted">Content</dt><dd className="font-semibold">{c.content_types.includes("image") ? "Text + branded graphic" : "Text only"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-muted">Products and links</dt>
                <dd><ul className="mt-1 space-y-1">{prods.map((p) => <li key={p.name}>{p.name}: {p.purchase_url ? <><span className="break-all font-mono text-xs">{p.purchase_url}</span> {p.url_confirmed_at ? <Badge tone="ok">confirmed</Badge> : <Badge tone="bad">unconfirmed</Badge>}</> : <span className="text-muted">no link</span>}</li>)}</ul></dd></div>
            </dl>
          </Card>
          <Card>
            <CardTitle title="Optimization" subtitle={c.optimization_mode === "learn" ? "Learning mode: each slot's angle is chosen by Thompson sampling, which favours angles that perform better while still testing others." : "Rotation mode: angles are used in a fixed order."}
              action={<OptimizationMode id={c.id} mode={c.optimization_mode} />} />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="text-xs text-muted"><tr><th className="py-1.5">Angle</th><th>Observations</th><th>Signal</th><th>Expected score</th><th>Chance best</th></tr></thead>
                <tbody className="divide-y divide-line">{opt.arms.map((a) => (
                  <tr key={a.angle}><td className="py-1.5">{a.angle}</td><td>{a.n}</td>
                    <td className="text-xs text-muted">{a.n === 0 ? "no data yet (exploring)" : [a.metricsPosts ? `${a.metricsPosts} with engagement metrics` : "", a.feedbackPosts ? `${a.feedbackPosts} from your approvals` : ""].filter(Boolean).join(", ")}</td>
                    <td>{(a.mean * 100).toFixed(0)}%</td>
                    <td><div className="flex items-center gap-2"><div className="progress w-20"><span style={{ width: `${a.probBest * 100}%` }} /></div><span className="text-xs">{Math.round(a.probBest * 100)}%</span></div></td></tr>
                ))}</tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">Signals: engagement rate relative to your median (needs 3+ posts with metrics), otherwise your approvals (approved as generated, approved after edits, rejected). Posting days and times never change automatically, because that would need your re-authorization.</p>
          </Card>
          <Card>
            <CardTitle title="Next slots" subtitle="Exact instants. Shown in UTC so you can verify the timezone conversion." />
            <ul className="divide-y divide-line text-sm">
              {upcoming.map((o) => <li key={o.localDate} className="flex flex-wrap justify-between gap-2 py-2"><span><b>{o.localDate}</b> {o.slot} {c.timezone}</span><span className="font-mono text-xs text-muted">{o.at.toISOString().replace(".000", "")}</span></li>)}
            </ul>
          </Card>
          <Card>
            <CardTitle title="Occurrence history" />
            {occ.length ? (
              <ul className="divide-y divide-line text-sm">
                {occ.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="w-28 font-semibold">{o.intended_local_date}</span>
                    <Badge>{o.state.toLowerCase().replace("_", " ")}</Badge>
                    {o.post_id && o.post_status && <Link href={`/posts/${o.post_id}`}><StatusBadge status={o.post_status} /></Link>}
                    {o.reason && <span className="w-full text-xs text-muted">{o.reason}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">No occurrences yet. They appear once the campaign is authorized and the worker is running.</p>}
          </Card>
        </div>
        <CampaignControls id={c.id} status={c.status} authorized={authorized} approvalMode={c.approval_mode} accountName={conn.display_name ?? "LinkedIn member"} isMock={conn.provider === "mock"} liveAllowed={conn.provider === "mock" || env().ALLOW_LIVE_PUBLISH} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardTitle title="Controlled autonomous publishing" subtitle="Let this campaign publish without approving each post, only inside limits you set. Checked when each post is prepared and again just before it is sent; any change to accounts, facts, links or campaign settings stops it until you renew." />
          <AutopublishPanel campaignId={c.id} campaignActive={c.status === "ACTIVE" && authorized} tz={c.timezone} maxPerDay={c.max_daily_posts}
            current={auths[0] ? { ...auths[0], expires_at: auths[0].expires_at.toISOString(), created_at: auths[0].created_at.toISOString() } : null}
            history={auths.map((a) => ({ ...a, expires_at: a.expires_at.toISOString(), created_at: a.created_at.toISOString() }))}
            connections={conns.map((x) => ({ id: x.id, name: x.name, provider: x.provider, isCampaign: x.id === c.connection_id,
              eligible: x.status === "ACTIVE" && Boolean(x.confirmed_at) && x.provider !== "tiktok", reason: x.provider === "tiktok" ? "TikTok needs per-post consent" : x.status !== "ACTIVE" || !x.confirmed_at ? "not ready" : null }))}
            angles={allowedAngles.length ? allowedAngles : [...ANGLES]} contentTypes={c.content_types} />
        </Card>
        <Card>
          <CardTitle title="Autonomy audit trail" />
          {autoEvents.length ? <ul className="space-y-1.5 text-sm">{autoEvents.map((e, k) => <li key={k}><b>{e.action.replace("autopublish.", "")}</b> <span className="text-muted">· {e.actor.startsWith("user:") ? "you" : "system"} · {fmtDate(e.created_at, ws.timezone)}</span></li>)}</ul> : <p className="text-sm text-muted">No autonomy events yet.</p>}
        </Card>
      </div>
    </>
  );
}
