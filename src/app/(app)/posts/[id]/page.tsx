import Link from "next/link";
import { notFound } from "next/navigation";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { composePlain } from "@/providers/linkedin/text";
import { Badge, Button, Card, CardTitle, PageHeader, StatusBadge, fmtDate } from "@/components/ui";
import { PostActions, ReconcilePanel, VerifyButton } from "./actions";

export const metadata = { title: "Post" };

const EVIDENCE: Record<string, { tone: "ok" | "info" | "warn"; label: string; help: string }> = {
  PROVIDER_ACCEPTED: { tone: "info", label: "Provider accepted", help: "LinkedIn returned a post ID. This proves acceptance, not that the post is publicly visible. Open it and confirm." },
  READBACK_VERIFIED: { tone: "ok", label: "Read-back verified", help: "Confirmed through an authorized LinkedIn read." },
  OWNER_VERIFIED: { tone: "ok", label: "Owner verified", help: "You confirmed the post on the correct LinkedIn profile." },
};

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { ws } = await requireWs();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const post = await q1<{ id: string; status: string; status_reason: string | null; scheduled_at: Date | null; latest_revision_id: string; approved_revision_id: string | null; campaign_id: string | null; connection_id: string; created_at: Date }>(
    `SELECT * FROM posts WHERE workspace_id=$1 AND id=$2`, [ws.id, id]);
  if (!post) notFound();
  const rev = (await q1<{ id: string; revision_no: number; caption: string; hashtags: string[]; media_asset_id: string | null; destination_url: string | null; content_hash: string; source: string; generator: Record<string, unknown>; approved_at: Date | null; approved_by: string | null; created_at: Date }>(
    `SELECT * FROM post_revisions WHERE id=$1`, [post.latest_revision_id]))!;
  const media = rev.media_asset_id ? await q1<{ kind: string; width: number; height: number; mime: string; byte_size: string }>(`SELECT kind, width, height, mime, byte_size FROM assets WHERE id=$1`, [rev.media_asset_id]) : null;
  const conn = (await q1<{ display_name: string | null; provider: string; status: string; external_account_id: string; avatar_url: string | null }>(`SELECT display_name, provider, status, external_account_id, avatar_url FROM social_connections WHERE id=$1`, [post.connection_id]))!;
  const pub = await q1<{ provider_post_id: string; permalink: string | null; accepted_at: Date; evidence_level: string; is_mock: boolean; owner_verified_at: Date | null; author_urn: string }>(`SELECT * FROM publications WHERE post_id=$1`, [id]);
  const attempts = await q<{ attempt_no: number; state: string; http_status: number | null; error_code: string | null; redacted_error: string | null; provider_correlation: string | null; started_at: Date; completed_at: Date | null }>(`SELECT * FROM publish_attempts WHERE post_id=$1 ORDER BY attempt_no`, [id]);
  const transitions = await q<{ from_state: string | null; to_state: string; reason: string | null; actor: string; at: Date }>(`SELECT * FROM post_transitions WHERE post_id=$1 ORDER BY at DESC LIMIT 40`, [id]);
  const campaign = post.campaign_id ? await q1<{ name: string }>(`SELECT name FROM campaigns WHERE id=$1`, [post.campaign_id]) : null;
  const approved = post.approved_revision_id === post.latest_revision_id;
  const isMock = conn.provider === "mock";
  const ev = pub ? EVIDENCE[pub.evidence_level] : null;
  return (
    <>
      <PageHeader title="Post" subtitle={`${campaign ? `Campaign: ${campaign.name} · ` : ""}Created ${fmtDate(post.created_at, ws.timezone)}`} action={<div className="flex items-center gap-2"><StatusBadge status={post.status} />{isMock && <Badge tone="warn">MOCK</Badge>}</div>} />
      {post.status_reason && !["PROVIDER_ACCEPTED", "VERIFIED"].includes(post.status) && <p className="mb-4 rounded-[12px] border border-line bg-elevated p-3 text-sm"><b>Status detail:</b> {post.status_reason}</p>}
      <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
        <div className="space-y-4">
          {post.status === "NEEDS_RECONCILIATION" && <ReconcilePanel postId={id} accountName={conn.display_name ?? "the bound profile"} />}
          {pub && ev && (
            <Card className="border-ok/40">
              <CardTitle title="Publication evidence" subtitle={ev.help} action={<Badge tone={ev.tone}>{ev.label}</Badge>} />
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-muted">Provider post ID</dt><dd className="break-all font-mono text-xs">{pub.provider_post_id}</dd></div>
                <div><dt className="text-muted">Accepted at</dt><dd className="font-semibold">{fmtDate(pub.accepted_at, ws.timezone)}</dd></div>
                <div><dt className="text-muted">Author (bound account)</dt><dd className="font-semibold">{conn.display_name} · <span className="font-mono text-xs">{pub.author_urn.replace(/(:)([^:]{3})[^:]*([^:]{3})$/, "$1$2••••$3")}</span></dd></div>
                <div><dt className="text-muted">Content hash</dt><dd className="break-all font-mono text-xs">{rev.content_hash.slice(0, 16)}…</dd></div>
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                {pub.permalink && !pub.is_mock && <Button asChild variant="primary"><a href={pub.permalink} target="_blank" rel="noopener noreferrer">Open on LinkedIn</a></Button>}
                {pub.evidence_level === "PROVIDER_ACCEPTED" && <VerifyButton postId={id} isMock={pub.is_mock} />}
              </div>
              {pub.permalink && !pub.is_mock && <p className="mt-2 text-xs text-muted">Link derived from the returned post ID. If it doesn't open, check your LinkedIn activity page instead.</p>}
              {pub.is_mock && <p className="mt-2 text-sm text-warn">MOCK receipt: nothing was sent to LinkedIn.</p>}
            </Card>
          )}
          <Card>
            <CardTitle title={`Content: revision ${rev.revision_no}`} subtitle={`${rev.source === "ai" ? "AI-assisted" : rev.source === "template" ? "Template-generated" : "Written manually"} · ${approved ? `approved by ${rev.approved_by?.startsWith("policy:") ? "campaign policy" : "you"} ${fmtDate(rev.approved_at, ws.timezone)}` : "not approved"}`}
              action={["DRAFT", "AWAITING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "BLOCKED", "MISSED", "REAUTH_REQUIRED"].includes(post.status) ? <Button asChild size="sm"><Link href={`/studio?post=${id}`}>Edit</Link></Button> : undefined} />
            <article className="overflow-hidden rounded-[12px] border border-line bg-[#1d2226]">
              <div className="flex items-center gap-2 p-3">
                {conn.avatar_url ? <img src={conn.avatar_url} alt="" className="size-10 rounded-full" /> : <div className="grid size-10 place-items-center rounded-full bg-[#0A66C2] text-sm font-bold">in</div>}
                <p className="text-sm font-semibold">{conn.display_name}</p>
              </div>
              <p className="whitespace-pre-wrap break-words px-3 pb-3 text-[14px] leading-relaxed">{composePlain(rev.caption, rev.hashtags, rev.destination_url)}</p>
              {rev.media_asset_id && (media?.kind.includes("video") ? <video src={`/api/assets/${rev.media_asset_id}/file`} controls className="w-full bg-black" /> : <img src={`/api/assets/${rev.media_asset_id}/file`} alt="Attached media" className="w-full" />)}
            </article>
            {media && <p className="mt-2 text-xs text-muted">Media: {media.mime}, {media.width}×{media.height}, {Math.round(Number(media.byte_size) / 1024)} KB</p>}
          </Card>
        </div>
        <div className="space-y-4">
          <PostActions
            postId={id} status={post.status} revisionId={rev.id} approved={approved} isCampaign={Boolean(post.campaign_id)} tz={ws.timezone}
            accountName={conn.display_name ?? "LinkedIn member"} accountStatus={conn.status} isMock={isMock} liveAllowed={isMock || env().ALLOW_LIVE_PUBLISH}
            scheduledAt={post.scheduled_at ? fmtDate(post.scheduled_at, ws.timezone) : null}
          />
          <Card>
            <CardTitle title="Send attempts" subtitle="Each external request is recorded before it is made." />
            {attempts.length ? (
              <ul className="space-y-2 text-sm">
                {attempts.map((a) => (
                  <li key={a.attempt_no} className="rounded-[10px] border border-line p-2.5">
                    <div className="flex justify-between"><b>#{a.attempt_no} · {a.state}</b><span className="text-muted">{a.http_status ?? ""}</span></div>
                    <p className="text-xs text-muted">{fmtDate(a.started_at, ws.timezone)}{a.provider_correlation ? ` · ref ${a.provider_correlation.slice(0, 18)}` : ""}</p>
                    {a.redacted_error && <p className="mt-1 text-xs text-bad">{a.error_code}: {a.redacted_error}</p>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">No send attempted yet.</p>}
          </Card>
          <Card>
            <CardTitle title="Timeline" />
            <ol className="space-y-2 text-sm">
              {transitions.map((t, i) => (
                <li key={i} className="border-l-2 border-line pl-3">
                  <p><b>{t.to_state}</b> <span className="text-xs text-muted">{fmtDate(t.at, ws.timezone)} · {t.actor.startsWith("user:") ? "you" : t.actor.startsWith("policy:") ? "campaign policy" : t.actor}</span></p>
                  {t.reason && <p className="text-xs text-muted">{t.reason}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
