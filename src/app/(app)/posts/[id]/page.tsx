import Link from "next/link";
import { notFound } from "next/navigation";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { composePlain } from "@/providers/linkedin/text";
import { Badge, Button, Card, CardTitle, PageHeader, StatusBadge, fmtDate } from "@/components/ui";
import { MetricsForm, PostActions, ReconcilePanel, VerifyButton } from "./actions";
import { ManualExport } from "./manual-export";
import { tiktokTitle } from "@/providers/tiktok/adapter";
import { carouselSlideIds } from "@/domain/assets";
import { previewLinkedInRequest } from "@/domain/preview";
import { CheckCircle2, XCircle } from "lucide-react";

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
  const rev = (await q1<{ platform_options: Record<string, unknown>; id: string; revision_no: number; caption: string; hashtags: string[]; media_asset_id: string | null; destination_url: string | null; content_hash: string; source: string; generator: Record<string, unknown>; approved_at: Date | null; approved_by: string | null; created_at: Date }>(
    `SELECT * FROM post_revisions WHERE id=$1`, [post.latest_revision_id]))!;
  const media = rev.media_asset_id ? await q1<{ kind: string; width: number; height: number; mime: string; byte_size: string }>(`SELECT kind, width, height, mime, byte_size FROM assets WHERE id=$1`, [rev.media_asset_id]) : null;
  const conn = (await q1<{ display_name: string | null; provider: string; status: string; external_account_id: string; avatar_url: string | null }>(`SELECT display_name, provider, status, external_account_id, avatar_url FROM social_connections WHERE id=$1`, [post.connection_id]))!;
  const pub = await q1<{ provider_post_id: string; permalink: string | null; accepted_at: Date; evidence_level: string; is_mock: boolean; owner_verified_at: Date | null; author_urn: string }>(`SELECT * FROM publications WHERE post_id=$1`, [id]);
  const attempts = await q<{ attempt_no: number; state: string; http_status: number | null; error_code: string | null; redacted_error: string | null; provider_correlation: string | null; started_at: Date; completed_at: Date | null }>(`SELECT * FROM publish_attempts WHERE post_id=$1 ORDER BY attempt_no`, [id]);
  const transitions = await q<{ from_state: string | null; to_state: string; reason: string | null; actor: string; at: Date }>(`SELECT * FROM post_transitions WHERE post_id=$1 ORDER BY at DESC LIMIT 40`, [id]);
  const metrics = pub ? await q<{ source: string; bucket: string | null; captured_at: Date; impressions: number | null; reactions: number | null; comments: number | null; reshares: number | null; members_reached: number | null; clicks: number | null }>(
    `SELECT source, bucket, captured_at, impressions, reactions, comments, reshares, members_reached, clicks FROM post_metrics WHERE post_id=$1 ORDER BY captured_at DESC`, [id]) : [];
  const slides = media?.kind === "rendered_document" && rev.media_asset_id ? await carouselSlideIds(ws.id, rev.media_asset_id) : [];
  const sendable = !["PROVIDER_ACCEPTED", "VERIFIED", "CANCELLED", "SENDING", "NEEDS_RECONCILIATION"].includes(post.status);
  const preview = sendable && ["linkedin", "mock"].includes(conn.provider) ? await previewLinkedInRequest(ws.id, id) : null;
  const yt = conn.provider === "youtube" ? (rev.platform_options as { title?: string; privacyStatus?: string; format?: string; madeForKids?: boolean; tags?: string[] }) : null;
  const tt = conn.provider === "tiktok" ? (rev.platform_options as { mode?: string; privacyLevel?: string; commercial?: boolean; yourBrand?: boolean; brandedContent?: boolean }) : null;
  const ig = conn.provider === "instagram" ? (rev.platform_options as { mediaType?: string; shareToFeed?: boolean; altText?: string; carouselAssetIds?: string[] }) : null;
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
          {pub && !pub.is_mock && (
            <Card>
              <CardTitle title="Performance" subtitle="Real figures only: LinkedIn API snapshots, or numbers you copy from LinkedIn's post analytics." />
              {metrics.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-sm">
                    <thead className="text-xs text-muted"><tr><th className="py-1.5">When</th><th>Source</th><th>Impressions</th><th>Reactions</th><th>Comments</th><th>Reshares</th></tr></thead>
                    <tbody className="divide-y divide-line">{metrics.map((m, i) => (
                      <tr key={i}><td className="py-1.5">{fmtDate(m.captured_at, ws.timezone)}</td><td>{m.source === "provider_api" ? `LinkedIn API (${m.bucket})` : "owner-entered"}</td>
                        <td>{m.impressions ?? "—"}</td><td>{m.reactions ?? "—"}</td><td>{m.comments ?? "—"}</td><td>{m.reshares ?? "—"}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <p className="text-sm text-muted">No metrics yet.</p>}
              <div className="mt-4 border-t border-line pt-4"><MetricsForm postId={id} /></div>
            </Card>
          )}
          <Card>
            {tt && <p className="mb-3 rounded-[10px] border border-line bg-elevated/40 p-3 text-sm"><b>TikTok:</b> {tt.mode === "direct" ? `Direct post · ${tt.privacyLevel ?? ""}` : tt.mode === "inbox" ? "Inbox draft (finish in TikTok)" : "Manual export"}{tt.commercial ? ` · ${tt.brandedContent ? "Paid partnership" : "Promotional content"}` : ""}</p>}
            {tt?.mode === "manual" && post.status === "APPROVED" && rev.media_asset_id && <ManualExport postId={id} videoUrl={`/api/assets/${rev.media_asset_id}/file`} caption={tiktokTitle(rev.caption, rev.hashtags)} />}
            {ig && <p className="mb-3 rounded-[10px] border border-line bg-elevated/40 p-3 text-sm"><b>Instagram:</b> {ig.mediaType === "REELS" ? `Reel${ig.shareToFeed === false ? " (Reels tab only)" : " (also in feed)"}` : ig.mediaType === "CAROUSEL" ? `Carousel · ${1 + (ig.carouselAssetIds?.length ?? 0)} items` : "Image"}{ig.altText ? ` · alt text: ${ig.altText}` : ""}</p>}
            {yt && <p className="mb-3 rounded-[10px] border border-line bg-elevated/40 p-3 text-sm"><b>YouTube:</b> {yt.title} · {yt.format === "short" ? "Short" : "Video"} · {yt.privacyStatus} · made for kids: {yt.madeForKids ? "yes" : "no"}{yt.tags?.length ? ` · tags: ${yt.tags.join(", ")}` : ""}</p>}
            <CardTitle title={`Content: revision ${rev.revision_no}`} subtitle={`${rev.source === "ai" ? "AI-assisted" : rev.source === "template" ? "Template-generated" : "Written manually"} · ${approved ? `approved by ${rev.approved_by?.startsWith("policy:") ? "campaign policy" : "you"} ${fmtDate(rev.approved_at, ws.timezone)}` : "not approved"}`}
              action={!["youtube", "instagram", "facebook", "tiktok"].includes(conn.provider) && ["DRAFT", "AWAITING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "BLOCKED", "MISSED", "REAUTH_REQUIRED"].includes(post.status) ? <Button asChild size="sm"><Link href={`/studio?post=${id}`}>Edit</Link></Button> : undefined} />
            <article className="overflow-hidden rounded-[12px] border border-line bg-[#1d2226]">
              <div className="flex items-center gap-2 p-3">
                {conn.avatar_url ? <img src={conn.avatar_url} alt="" className="size-10 rounded-full" /> : <div className="grid size-10 place-items-center rounded-full bg-[#0A66C2] text-sm font-bold">in</div>}
                <p className="text-sm font-semibold">{conn.display_name}</p>
              </div>
              <p className="whitespace-pre-wrap break-words px-3 pb-3 text-[14px] leading-relaxed">{composePlain(rev.caption, rev.hashtags, rev.destination_url)}</p>
              {rev.media_asset_id && (media?.kind.includes("video") ? <video src={`/api/assets/${rev.media_asset_id}/file`} controls className="w-full bg-black" />
                : media?.kind === "rendered_document" ? (
                  <div>
                    <div className="flex snap-x gap-2 overflow-x-auto p-2" aria-label="Carousel slides">{slides.map((s, i) => <img key={s} src={`/api/assets/${s}/file`} alt={`Slide ${i + 1}`} className="w-[78%] shrink-0 snap-start rounded-[8px]" />)}</div>
                    <a href={`/api/assets/${rev.media_asset_id}/file`} target="_blank" rel="noopener" className="block px-3 pb-3 text-sm text-ember underline">Open PDF ({slides.length} pages)</a>
                  </div>)
                : <img src={`/api/assets/${rev.media_asset_id}/file`} alt="Attached media" className="w-full" />)}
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
          {preview && (
            <Card className={preview.ready ? "border-ok/40" : ""}>
              <CardTitle title="Ready to send?" subtitle={preview.isMock ? "Checks for this post (MOCK account: nothing reaches LinkedIn)." : "Checks the worker repeats immediately before sending."} />
              <ul className="space-y-1.5 text-sm">{preview.checks.map((c) => (
                <li key={c.label} className="flex items-start gap-2">{c.ok ? <CheckCircle2 size={18} className="mt-px shrink-0 text-ok" aria-label="Pass" /> : <XCircle size={18} className="mt-px shrink-0 text-bad" aria-label="Not yet" />}
                  <span>{c.label}{c.detail ? <span className="text-xs text-muted"> · {c.detail}</span> : null}</span></li>
              ))}</ul>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer font-semibold">What will be sent to LinkedIn</summary>
                <p className="mt-2 text-xs text-muted">Built by the same code that sends the post. No request is made here; the author is masked and the token is never shown.</p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs">{preview.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                <pre className="mt-2 max-h-72 overflow-auto rounded-[10px] bg-black/40 p-3 text-[11px] leading-relaxed">{`${preview.endpoint}\n${Object.entries(preview.headers).map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${JSON.stringify(preview.body, null, 2)}`}</pre>
              </details>
            </Card>
          )}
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
