import Link from "next/link";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { Badge, Card, Empty, PageHeader, StatusBadge, cn, fmtDate } from "@/components/ui";

export const metadata = { title: "Publication History" };

const TABS = {
  published: { label: "Published", statuses: ["PROVIDER_ACCEPTED", "VERIFIED"] },
  scheduled: { label: "Scheduled", statuses: ["SCHEDULED", "QUEUED", "RENDERING", "MEDIA_READY", "SENDING", "RETRY_WAIT"] },
  drafts: { label: "Drafts & approval", statuses: ["DRAFT", "AWAITING_APPROVAL", "APPROVED"] },
  problems: { label: "Needs attention", statuses: ["NEEDS_RECONCILIATION", "FAILED", "BLOCKED", "REAUTH_REQUIRED", "MISSED"] },
  all: { label: "All", statuses: null },
} as const;

const EV: Record<string, { tone: "ok" | "info"; label: string }> = { PROVIDER_ACCEPTED: { tone: "info", label: "Provider accepted" }, READBACK_VERIFIED: { tone: "ok", label: "Read-back verified" }, OWNER_VERIFIED: { tone: "ok", label: "Owner verified" } };

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { ws } = await requireWs();
  const tabKey = ((await searchParams).tab ?? "published") as keyof typeof TABS;
  const tab = TABS[tabKey] ?? TABS.published;
  const rows = await q<{ id: string; status: string; status_reason: string | null; scheduled_at: Date | null; created_at: Date; caption: string; media_asset_id: string | null; account: string | null; is_mock: boolean; campaign: string | null; provider_post_id: string | null; permalink: string | null; accepted_at: Date | null; evidence_level: string | null }>(
    `SELECT p.id, p.status, p.status_reason, p.scheduled_at, p.created_at, r.caption, r.media_asset_id, sc.display_name AS account, sc.provider='mock' AS is_mock, c.name AS campaign,
            pb.provider_post_id, pb.permalink, pb.accepted_at, pb.evidence_level
       FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections sc ON sc.id=p.connection_id
       LEFT JOIN campaigns c ON c.id=p.campaign_id LEFT JOIN publications pb ON pb.post_id=p.id
      WHERE p.workspace_id=$1 AND ($2::text[] IS NULL OR p.status = ANY($2::text[]))
      ORDER BY COALESCE(pb.accepted_at, p.scheduled_at, p.created_at) DESC LIMIT 100`,
    [ws.id, tab.statuses],
  );
  return (
    <>
      <PageHeader title="Publication History" subtitle="Every post, its exact account, the approved revision and the evidence returned by LinkedIn." />
      <nav aria-label="Filter" className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {Object.entries(TABS).map(([k, t]) => <Link key={k} href={`/history?tab=${k}`} aria-current={k === tabKey ? "page" : undefined} className={cn("flex min-h-10 shrink-0 items-center rounded-full border px-4 text-sm font-semibold", k === tabKey ? "border-ember bg-ember/15 text-ember" : "border-line text-muted")}>{t.label}</Link>)}
      </nav>
      {rows.length ? (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Card className="flex gap-3 p-3 sm:p-4">
                {r.media_asset_id && <img src={`/api/assets/${r.media_asset_id}/file`} alt="" className="hidden size-20 shrink-0 rounded-[10px] object-cover sm:block" loading="lazy" />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={r.status} />
                    {r.evidence_level && <Badge tone={EV[r.evidence_level]?.tone ?? "info"}>{EV[r.evidence_level]?.label}</Badge>}
                    {r.is_mock && <Badge tone="warn">MOCK</Badge>}
                    <span className="text-xs text-muted">{r.account}{r.campaign ? ` · ${r.campaign}` : ""}</span>
                  </div>
                  <Link href={`/posts/${r.id}`} className="mt-1 line-clamp-2 block text-sm hover:text-ember">{r.caption}</Link>
                  <p className="mt-1 text-xs text-muted">
                    {r.accepted_at ? `Accepted ${fmtDate(r.accepted_at, ws.timezone)}` : r.scheduled_at ? `Scheduled ${fmtDate(r.scheduled_at, ws.timezone)}` : `Created ${fmtDate(r.created_at, ws.timezone)}`}
                    {r.provider_post_id && <> · <span className="font-mono">{r.provider_post_id}</span></>}
                  </p>
                  {r.status_reason && tabKey === "problems" && <p className="mt-1 text-xs text-warn">{r.status_reason}</p>}
                </div>
                {r.permalink && !r.is_mock && <a href={r.permalink} target="_blank" rel="noopener noreferrer" className="self-center whitespace-nowrap text-sm font-semibold text-ember hover:underline">Open on LinkedIn</a>}
              </Card>
            </li>
          ))}
        </ul>
      ) : <Empty title="Nothing here yet" />}
    </>
  );
}
