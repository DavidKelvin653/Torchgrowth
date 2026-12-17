import { q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { notFound } from "@/lib/errors";
import { workerStatus } from "@/lib/page";
import { buildPostBody, apiVersionStatus } from "@/providers/linkedin/adapter";
import { composeCommentary, LINKEDIN_COMMENTARY_LIMIT } from "@/providers/linkedin/text";
import { PUBLISH_SCOPE } from "./connections";

export type Check = { label: string; ok: boolean; detail?: string };

/**
 * Dry run: the exact request the worker would send for this post, built by the same function as the
 * real send. Makes no network call. Author is masked and the token is never included.
 */
export async function previewLinkedInRequest(workspaceId: string, postId: string) {
  const p = await q1<{ status: string; latest_revision_id: string; approved_revision_id: string | null; connection_id: string }>(
    `SELECT status, latest_revision_id, approved_revision_id, connection_id FROM posts WHERE workspace_id=$1 AND id=$2`, [workspaceId, postId]);
  if (!p) throw notFound("Post");
  const rev = (await q1<{ caption: string; hashtags: string[]; destination_url: string | null; media_asset_id: string | null; author_urn: string; generator: { altText?: string; documentTitle?: string } }>(
    `SELECT caption, hashtags, destination_url, media_asset_id, author_urn, generator FROM post_revisions WHERE id=$1`, [p.latest_revision_id]))!;
  const conn = (await q1<{ provider: string; status: string; scopes: string[]; token_expires_at: Date | null; confirmed_at: Date | null; display_name: string | null; last_check_ok: boolean | null }>(
    `SELECT provider, status, scopes, token_expires_at, confirmed_at, display_name, last_check_ok FROM social_connections WHERE id=$1`, [p.connection_id]))!;
  const media = rev.media_asset_id ? await q1<{ kind: string; mime: string; byte_size: string }>(`SELECT kind, mime, byte_size FROM assets WHERE id=$1`, [rev.media_asset_id]) : null;

  const commentary = composeCommentary(rev.caption, rev.hashtags, rev.destination_url);
  const kind = media ? (media.kind.includes("video") ? "video" : media.kind === "rendered_document" ? "document" : "image") : null;
  const placeholder = kind ? `<${kind} URN assigned by LinkedIn after upload>` : "";
  const maskedAuthor = rev.author_urn.replace(/(urn:li:person:)(.{2}).*(.{2})$/, "$1$2••••$3");
  const body = buildPostBody({
    authorUrn: maskedAuthor, commentary,
    media: kind ? { mediaUrn: placeholder, altText: kind === "document" ? undefined : rev.generator.altText, title: kind === "document" ? (rev.generator.documentTitle || rev.caption.split("\n")[0]!).slice(0, 100) : undefined } : undefined,
  });
  const steps: string[] = [];
  if (kind === "image" || kind === "document") {
    const col = kind === "image" ? "images" : "documents";
    steps.push(`POST /rest/${col}?action=initializeUpload (owner = your member URN)`, `PUT ${media!.mime}, ${Math.round(Number(media!.byte_size) / 1024)} KB, to the upload URL LinkedIn returns`, `GET /rest/${col}/{urn} until status is AVAILABLE`);
  } else if (kind === "video") {
    steps.push(`POST /rest/videos?action=initializeUpload (fileSizeBytes ${media!.byte_size})`, "PUT each byte range to the returned upload URLs, collecting ETags", "POST /rest/videos?action=finalizeUpload", "GET /rest/videos/{urn} until status is AVAILABLE");
  }
  steps.push("POST /rest/posts with the body below; the post ID comes back in the x-restli-id header");

  const e = env();
  const worker = await workerStatus();
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  const days = conn.token_expires_at ? (conn.token_expires_at.getTime() - Date.now()) / 864e5 : null;
  const live = conn.provider === "linkedin";
  const version = apiVersionStatus(e.LINKEDIN_API_VERSION || undefined);
  const checks: Check[] = [
    { label: "Latest revision approved", ok: p.approved_revision_id === p.latest_revision_id },
    { label: `Account confirmed: ${conn.display_name ?? "LinkedIn member"}`, ok: conn.status === "ACTIVE" && Boolean(conn.confirmed_at), detail: conn.status },
    { label: `Publishing permission (${PUBLISH_SCOPE})`, ok: conn.scopes.includes(PUBLISH_SCOPE) },
    { label: "Access token valid for at least 1 more day", ok: days !== null && days > 1, detail: days !== null ? `${Math.floor(days)} days left` : "unknown" },
    { label: `Post length within ${LINKEDIN_COMMENTARY_LIMIT} characters`, ok: commentary.length <= LINKEDIN_COMMENTARY_LIMIT, detail: `${commentary.length} characters after formatting` },
    { label: "Worker online", ok: worker.state === "online" },
    { label: "Emergency stop off", ok: !stop?.value.stopped },
  ];
  if (live) {
    checks.push({ label: "Live publishing enabled on the server (ALLOW_LIVE_PUBLISH)", ok: e.ALLOW_LIVE_PUBLISH });
    checks.push({ label: "LinkedIn API version", ok: version.ok, detail: version.message });
    checks.push({ label: "Last connection test passed", ok: conn.last_check_ok === true, detail: conn.last_check_ok === null ? "not tested yet: use Test connection" : undefined });
  }
  return {
    isMock: !live,
    endpoint: "POST https://api.linkedin.com/rest/posts",
    headers: { Authorization: "Bearer •••• (never shown)", "LinkedIn-Version": e.LINKEDIN_API_VERSION || "<not set>", "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" },
    steps, body, checks, ready: checks.every((c) => c.ok),
  };
}
