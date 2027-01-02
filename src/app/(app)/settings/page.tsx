import Link from "next/link";
import { pageContext } from "@/lib/page";
import { q } from "@/lib/db";
import { env, linkedinConfigured, mockProviderAllowed } from "@/lib/env";
import { aiDescription } from "@/content/ai";
import { Badge, Card, CardTitle, PageHeader, fmtDate } from "@/components/ui";
import { flags } from "@/network/network";
import { listenOn } from "@/listen/listen";
import { CareerCredits, ListenSwitch, NetworkSwitches, StudiosPreview } from "@/components/studio";
import { studiosOn } from "@/domain/studios";
import { capOf, given } from "@/career/credits";
import { DeleteWorkspace, NewWorkspace, WorkspaceSettings } from "./settings";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { ws, user } = await pageContext(), runs = user.role === "owner";
  const e = env();
  const ai = aiDescription();
  const auditRows = ws ? await q<{ actor: string; action: string; entity_type: string | null; created_at: Date }>(`SELECT actor, action, entity_type, created_at FROM audit_events WHERE workspace_id=$1 OR ($2 AND workspace_id IS NULL) ORDER BY created_at DESC LIMIT 25`, [ws.id, runs]) : [];
  const usage = ws ? await q<{ provider: string; units: string; unit_name: string }>(`SELECT provider, sum(units)::text AS units, unit_name FROM usage_ledger WHERE workspace_id=$1 AND created_at > now() - interval '30 days' GROUP BY 1,3`, [ws.id]) : [];
  const b = (ws?.brand_settings ?? {}) as Record<string, unknown>;
  return (
    <>
      <PageHeader title="Settings" subtitle={runs ? "Workspace, brand kit, publishing safety and cost policy." : "Your business and brand kit."} />
      <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
        <div className="space-y-4">
          {ws ? (
            <WorkspaceSettings ws={{ id: ws.id, name: ws.name, timezone: ws.timezone, dailyPostCap: ws.daily_post_cap, brandName: String(b.brandName ?? ""), audience: String(b.audience ?? ""), tone: String(b.tone ?? ""), defaultCta: String(b.defaultCta ?? ""), defaultHashtags: ((b.defaultHashtags as string[]) ?? []).join(" "), forbiddenClaims: ((b.forbiddenClaims as string[]) ?? []).join("\n"), approvedTips: ((b.approvedTips as string[]) ?? []).join("\n"), accentColor: String(b.accentColor ?? "#FF6A27") }} />
          ) : <Card><p>{runs ? "Create your first workspace to begin." : "You have no business here. Ask the person who gave you access for a new link."}</p></Card>}
          {runs && <NewWorkspace defaultTz={e.APP_DEFAULT_TIMEZONE} />}
          {ws?.role === "owner" && <Card><CardTitle title="Your information" /><p className="text-sm text-muted">Download everything Torch holds for {ws.name}: customers, chats, orders, invoices, payments, content and files. It works whatever plan you have. The file holds customers&apos; details, so keep it safe.</p><p className="mt-3"><a className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-medium hover:bg-elevated" href={`/api/export?ws=${ws.id}`} download>Download everything</a></p></Card>}
          {ws?.role === "owner" && <Card><CardTitle title="Customer information" /><p className="text-sm text-muted">How long you keep chats and pictures, and the privacy page for your customers.</p><Link className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-medium hover:bg-elevated" href="/settings/data">Open customer information</Link></Card>}
          {ws && <DeleteWorkspace id={ws.id} name={ws.name} />}
          <Card>
            <CardTitle title="Audit log" subtitle="Recent security-relevant actions (redacted)." />
            <ul className="divide-y divide-line text-sm">{auditRows.map((a, i) => <li key={i} className="flex flex-wrap justify-between gap-2 py-1.5"><span className="font-mono text-xs">{a.action}</span><span className="text-xs text-muted">{a.actor.startsWith("user:") ? "you" : a.actor} · {fmtDate(a.created_at, ws?.timezone ?? "UTC")}</span></li>)}</ul>
          </Card>
        </div>
        <div className="space-y-4">
          {runs && <Card><CardTitle title="Backups and alerts" /><p className="text-sm text-muted">Nightly copies of everything, problems, alerts on your phone and the public status page.</p><Link className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-medium hover:bg-elevated" href="/settings/health">Open backups and alerts</Link></Card>}
          {runs && <Card><CardTitle title="Studios" /><StudiosPreview on={await studiosOn()} />{(await studiosOn()) && <CareerCredits cap={await capOf()} given={await given()} />}{(await studiosOn()) && <NetworkSwitches {...await flags()} />}<ListenSwitch on={await listenOn()} /></Card>}
          {runs && <Card>
            <CardTitle title="Publishing safety" />
            <ul className="space-y-2 text-sm">
              <li className="flex justify-between gap-2">LinkedIn app configured {linkedinConfigured() ? <Badge tone="ok">yes</Badge> : <Badge tone="warn">no</Badge>}</li>
              <li className="flex justify-between gap-2">API version {e.LINKEDIN_API_VERSION ? <Badge>{e.LINKEDIN_API_VERSION}</Badge> : <Badge tone="warn">unset</Badge>}</li>
              <li className="flex justify-between gap-2">Live publishing (ALLOW_LIVE_PUBLISH) {e.ALLOW_LIVE_PUBLISH ? <Badge tone="ok">enabled</Badge> : <Badge tone="bad">disabled</Badge>}</li>
              <li className="flex justify-between gap-2">Mock provider {mockProviderAllowed() ? <Badge tone="warn">enabled (dev only)</Badge> : <Badge>off</Badge>}</li>
              <li className="flex justify-between gap-2">Missed-post grace window <Badge>{e.SCHEDULE_GRACE_MINUTES} min</Badge></li>
            </ul>
          </Card>}
          <Card>
            <CardTitle title="AI and cost policy" />
            <p className="text-sm">{ai.label}</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Templates and manual posting work with no AI model and no API cost.</li>
              <li>TorchCo funds no inference, hosting or storage for free/self-hosted use, and nothing falls back to a paid service automatically.</li>
              <li>An AI model is configured by the server owner (environment variables); its usage is billed by that provider to the owner.</li>
              <li>No paid advertising exists in this version.</li>
            </ul>
            {usage.length > 0 && <div className="mt-3 text-sm"><p className="font-semibold">AI usage, last 30 days</p>{usage.map((u) => <p key={u.provider} className="text-muted">{u.provider}: {u.units} {u.unit_name}</p>)}</div>}
          </Card>
          <Card>
            <CardTitle title="Your data" />
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Disconnecting an account deletes its stored tokens and attempts revocation at LinkedIn.</li>
              <li>Deleting records here never deletes posts already on LinkedIn. Delete those on LinkedIn.</li>
              <li>Delete a whole workspace and its data from the Danger zone on this page.</li>
              <li>See docs/privacy.md for retention, backups and deletion details.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
