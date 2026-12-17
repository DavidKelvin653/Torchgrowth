import fs from "node:fs";
import { tiktokApiBase } from "../oauth";
import {
  ProviderError, type ConnectionAuth, type ConnectionCheck, type MediaStatus, type PostMetrics, type ProviderCapabilities,
  type PublicationReceipt, type PublishingProvider, type PublishInput,
} from "../types";

/**
 * TikTok Content Posting API (TikTok for Developers: "Post Content Directly", "Upload Content", "Query Creator Info",
 * "Send a Video File", "Get Post Status", "Content Sharing Guidelines"; Display API "Query Videos").
 *   creator_info/query (before EVERY post) → video/init (direct) or inbox/video/init (draft) with FILE_UPLOAD →
 *   PUT chunks to upload_url (206 … 201) → status/fetch (PUBLISH_COMPLETE | SEND_TO_USER_INBOX | FAILED …).
 * Unaudited apps: posts are private (SELF_ONLY) and at most 5 users per 24 h. TikTok does not allow internal-only
 * upload tools; "manual" mode exports the video and caption for the owner to post in the TikTok app.
 */
export type TikTokMode = "direct" | "inbox" | "manual";
export type TikTokOptions = {
  mode: TikTokMode;
  privacyLevel?: "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercial: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  isAigc?: boolean;
  coverTimestampMs?: number;
  /** The owner accepted TikTok's Music Usage Confirmation (and Branded Content Policy when applicable). */
  consent: boolean;
};

export const TT = { titleMax: 2200, singleChunkMax: 64 * 1024 * 1024, chunk: 10_000_000, minChunk: 5 * 1024 * 1024 } as const;

/** Deterministic checks of TikTok's required posting rules (Content Sharing Guidelines). */
export function validateTikTokOptions(o: Partial<TikTokOptions>, video: { kind: string; durationMs: number | null } | null): string[] {
  const p: string[] = [];
  if (!video || !video.kind.includes("video")) p.push("TikTok posts from Torch Growth need a video");
  if (!["direct", "inbox", "manual"].includes(o.mode ?? "")) p.push("Choose how to post: direct, TikTok inbox draft, or manual export");
  if (o.mode === "direct" && !o.privacyLevel) p.push("Choose who can view the video (TikTok requires an explicit choice, with no default)");
  if (o.commercial && !o.yourBrand && !o.brandedContent) p.push("Commercial content: choose 'Your brand', 'Branded content', or both");
  if (!o.commercial && (o.yourBrand || o.brandedContent)) p.push("Turn on commercial content disclosure to label it");
  if (o.brandedContent && o.privacyLevel === "SELF_ONLY") p.push("Branded content visibility cannot be set to private");
  if (o.mode !== "manual" && o.consent !== true) p.push(o.brandedContent ? "Agree to TikTok's Branded Content Policy and Music Usage Confirmation" : "Agree to TikTok's Music Usage Confirmation");
  return p;
}

export function tiktokTitle(caption: string, hashtags: string[]) {
  const tags = [...new Set(hashtags.map((t) => "#" + t.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter((t) => t.length > 1))];
  return [caption.trim(), tags.join(" ")].filter(Boolean).join("\n\n");
}

/** Chunk plan per "Send a Video File": ≤64 MB in one chunk; otherwise 10 MB chunks, the remainder in the last chunk. */
export function chunkPlan(size: number) {
  if (size <= TT.singleChunkMax) return { chunkSize: size, count: 1 };
  const count = Math.floor(size / TT.chunk);
  return { chunkSize: TT.chunk, count };
}

/**
 * TikTok returns post/video IDs as int64. JSON.parse would round values above 2^53 (wrong post IDs and links),
 * so large integers are read as strings before parsing.
 */
export function parseLossless<T>(text: string): T {
  if (!text) return {} as T;
  try {
    return JSON.parse(text.replace(/([:[,]\s*)(-?\d{16,})(?=\s*[,\]}])/g, '$1"$2"')) as T;
  } catch {
    return {} as T;
  }
}

type Envelope<T> = { data?: T; error?: { code?: string; message?: string; log_id?: string } };
type CreatorInfo = { creator_username?: string; creator_nickname?: string; privacy_level_options?: string[]; comment_disabled?: boolean; duet_disabled?: boolean; stitch_disabled?: boolean; max_video_post_duration_sec?: number };
type Status = { status?: string; fail_reason?: string; publicaly_available_post_id?: (number | string)[]; uploaded_bytes?: number };

export class TikTokAdapter implements PublishingProvider {
  constructor(private opts: { fetchImpl?: typeof fetch; timeoutMs?: number; pollIntervalMs?: number; maxPolls?: number; sleep?: (ms: number) => Promise<void> } = {}) {}
  private get f() { return this.opts.fetchImpl ?? fetch; }
  private sleep(ms: number) { return this.opts.sleep ? this.opts.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms)); }

  getCapabilities(): ProviderCapabilities {
    return {
      provider: "tiktok", text: false, image: false, video: true, documents: false, analytics: true, readback: true, mediaInPublish: true,
      maxCommentaryChars: TT.titleMax, isMock: false,
      notes: [
        "Until the app passes TikTok's Content Posting API audit, every direct post is private (SELF_ONLY) and at most 5 users can post per day.",
        "TikTok does not allow internal-only upload tools; use inbox drafts or manual export where direct posting is not approved.",
        "TikTok processes videos after upload; it can take a few minutes before a post is visible.",
      ],
    };
  }

  formatText(caption: string, hashtags: string[]) {
    return tiktokTitle(caption, hashtags);
  }

  private classify(status: number, code: string, message: string, phase: "safe" | "upload"): never {
    const msg = `TikTok ${status}${code ? ` (${code})` : ""}${message ? `: ${message.slice(0, 200)}` : ""}`;
    if (status === 401 && code === "scope_not_authorized") throw new ProviderError("permission", `${msg}. Reconnect TikTok and allow posting.`, status);
    if (status === 401 || code === "access_token_invalid") throw new ProviderError("auth", msg, status);
    if (code === "spam_risk_too_many_posts" || code === "reached_active_user_cap" || code === "rate_limit_exceeded" || status === 429) throw new ProviderError("rate_limited", msg, status, code === "rate_limit_exceeded" ? 60 : 3600 * 6);
    if (["spam_risk_user_banned_from_posting", "unaudited_client_can_only_post_to_private_accounts", "url_ownership_unverified"].includes(code) || status === 403) {
      if (code === "privacy_level_option_mismatch") throw new ProviderError("validation", `${msg}. Choose one of the creator's current privacy options.`, status);
      throw new ProviderError("permission", msg, status);
    }
    if (status >= 400 && status < 500) throw new ProviderError("validation", msg, status);
    throw new ProviderError(phase === "upload" ? "ambiguous" : "not_sent", msg, status);
  }

  private async api<T>(path: string, token: string, body: unknown, phase: "safe" | "upload" = "safe"): Promise<T> {
    let res: Response;
    try {
      res = await this.f(`${tiktokApiBase()}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(this.opts.timeoutMs ?? 60_000), redirect: "error" });
    } catch (e) {
      throw new ProviderError("not_sent", `Network error talking to TikTok: ${(e as Error).name}`);
    }
    const j = parseLossless<Envelope<T>>(await res.text().catch(() => ""));
    const code = j.error?.code ?? "";
    if (!res.ok || (code && code !== "ok")) this.classify(res.status === 200 ? 400 : res.status, code, j.error?.message ?? "", phase);
    return (j.data ?? {}) as T;
  }

  creatorInfo(auth: ConnectionAuth) {
    return this.api<CreatorInfo>("/v2/post/publish/creator_info/query/", auth.accessToken, {});
  }

  async uploadMedia(): Promise<never> {
    throw new ProviderError("validation", "TikTok media is sent during publish()");
  }
  async getMediaStatus(): Promise<MediaStatus> {
    return { state: "AVAILABLE" };
  }

  private assertUploadUrl(url: string) {
    const u = new URL(url);
    const test = process.env.NODE_ENV !== "production" && process.env.TIKTOK_API_BASE_OVERRIDE ? new URL(process.env.TIKTOK_API_BASE_OVERRIDE).host : null;
    if (!(u.protocol === "https:" && /(^|\.)tiktokapis\.com$/.test(u.hostname)) && u.host !== test) throw new ProviderError("not_sent", `Refusing upload URL on unexpected host ${u.hostname}`);
  }

  async publish(input: PublishInput): Promise<PublicationReceipt> {
    const o = (input.platformOptions ?? {}) as Partial<TikTokOptions>;
    const video = input.files?.main;
    const problems = validateTikTokOptions(o, video ?? null);
    if ([...input.commentary].length > TT.titleMax) problems.push("TikTok captions are limited to 2,200 characters");
    if (o.mode === "manual") problems.push("This post is set to manual export: publish it yourself in the TikTok app, then record the link on the post page");
    if (problems.length) throw new ProviderError("validation", problems.join("; "));
    const token = input.auth.accessToken;

    // 1) Fresh creator info before every post (required). Enforce its limits deterministically.
    const info = await this.creatorInfo(input.auth);
    if (o.mode === "direct" && !(info.privacy_level_options ?? []).includes(o.privacyLevel!))
      throw new ProviderError("validation", `The creator's privacy options changed (now: ${(info.privacy_level_options ?? []).join(", ") || "none"}). Choose again.`);
    if (info.max_video_post_duration_sec && video!.durationMs && video!.durationMs / 1000 > info.max_video_post_duration_sec)
      throw new ProviderError("validation", `This creator can post videos up to ${info.max_video_post_duration_sec} s; this video is ${Math.round(video!.durationMs / 1000)} s`);

    // 2) Initialise (no post exists until the upload completes).
    const plan = chunkPlan(video!.byteSize);
    const postInfo = o.mode === "direct" ? {
      title: input.commentary, privacy_level: o.privacyLevel,
      disable_comment: !o.allowComment || Boolean(info.comment_disabled), disable_duet: !o.allowDuet || Boolean(info.duet_disabled), disable_stitch: !o.allowStitch || Boolean(info.stitch_disabled),
      brand_content_toggle: Boolean(o.commercial && o.brandedContent), brand_organic_toggle: Boolean(o.commercial && o.yourBrand), is_aigc: Boolean(o.isAigc),
      ...(o.coverTimestampMs !== undefined ? { video_cover_timestamp_ms: o.coverTimestampMs } : {}),
    } : undefined;
    const init = await this.api<{ publish_id?: string; upload_url?: string }>(o.mode === "direct" ? "/v2/post/publish/video/init/" : "/v2/post/publish/inbox/video/init/", token, {
      ...(postInfo ? { post_info: postInfo } : {}),
      source_info: { source: "FILE_UPLOAD", video_size: video!.byteSize, chunk_size: plan.chunkSize, total_chunk_count: plan.count },
    });
    if (!init.publish_id || !init.upload_url) throw new ProviderError("not_sent", "TikTok did not return an upload session");
    this.assertUploadUrl(init.upload_url);

    // 3) Upload chunks; only completing the last chunk starts posting.
    await this.uploadChunks(init.upload_url, init.publish_id, token, video!.path, video!.byteSize, video!.mime, plan);

    // 4) Status (TikTok processes asynchronously; do not wait long).
    const status = await this.pollStatus(init.publish_id, token);
    const warnings: string[] = [];
    if (status.status === "FAILED") throw new ProviderError("validation", `TikTok could not post the video (${status.fail_reason ?? "unknown reason"})`);
    const publicId = status.publicaly_available_post_id?.[0] !== undefined ? String(status.publicaly_available_post_id[0]) : null;
    if (o.mode === "inbox") warnings.push("Sent to the creator's TikTok inbox: open the notification in TikTok to edit and post it.");
    else if (status.status !== "PUBLISH_COMPLETE") warnings.push("TikTok is still processing the video; it can take a few minutes to appear on the profile.");
    else if (!publicId) warnings.push("Posted. TikTok shows it publicly only after moderation (and never while the app is unaudited, when posts are private).");
    return {
      providerPostId: publicId ?? init.publish_id, httpStatus: 200, readbackVerified: status.status === "PUBLISH_COMPLETE",
      permalink: publicId && info.creator_username ? `https://www.tiktok.com/@${info.creator_username}/video/${publicId}` : undefined, warnings,
    };
  }

  private async uploadChunks(url: string, publishId: string, token: string, path: string, size: number, mime: string, plan: { chunkSize: number; count: number }) {
    const fh = await fs.promises.open(path, "r");
    try {
      for (let i = 0; i < plan.count; i++) {
        const start = i * plan.chunkSize;
        const end = i === plan.count - 1 ? size - 1 : start + plan.chunkSize - 1;
        const buf = Buffer.alloc(end - start + 1);
        await fh.read(buf, 0, buf.length, start);
        const last = i === plan.count - 1;
        let res: Response | null = null;
        try {
          res = await this.f(url, { method: "PUT", headers: { "Content-Type": mime, "Content-Length": String(buf.length), "Content-Range": `bytes ${start}-${end}/${size}` }, body: buf, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 300_000), redirect: "error" });
        } catch {
          res = null;
        }
        if (res && (res.status === 206 || (res.status === 201 && last))) continue;
        if (res && res.status >= 400 && res.status < 500) throw new ProviderError("not_sent", `TikTok refused the upload (${res.status}); nothing was posted`);
        // Unknown outcome: ask TikTok how many bytes it has.
        const st = await this.status(publishId, token).catch(() => null);
        if (st && typeof st.uploaded_bytes === "number" && st.uploaded_bytes < size && st.status !== "PUBLISH_COMPLETE") throw new ProviderError("not_sent", "The upload was interrupted before completion; nothing was posted");
        if (st && (st.uploaded_bytes === size || ["PUBLISH_COMPLETE", "SEND_TO_USER_INBOX"].includes(st.status ?? ""))) return;
        throw new ProviderError(last ? "ambiguous" : "not_sent", last ? "The final upload response was lost; check TikTok before resending" : "The upload was interrupted; nothing was posted");
      }
    } finally {
      await fh.close();
    }
  }

  private status(publishId: string, token: string) {
    return this.api<Status>("/v2/post/publish/status/fetch/", token, { publish_id: publishId });
  }

  private async pollStatus(publishId: string, token: string): Promise<Status> {
    let last: Status = {};
    for (let i = 0; i < (this.opts.maxPolls ?? 6); i++) {
      try {
        last = await this.status(publishId, token);
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "auth") throw e;
        return last; // the upload completed; status is informational
      }
      if (["PUBLISH_COMPLETE", "FAILED", "SEND_TO_USER_INBOX"].includes(last.status ?? "")) return last;
      await this.sleep(this.opts.pollIntervalMs ?? 10_000);
    }
    return last;
  }

  async checkConnection(auth: ConnectionAuth): Promise<ConnectionCheck> {
    const res = await this.f(`${tiktokApiBase()}/v2/user/info/?fields=open_id`, { headers: { Authorization: `Bearer ${auth.accessToken}` }, signal: AbortSignal.timeout(20000), redirect: "error" });
    if (res.status === 401) return { ok: false, detail: "TikTok rejected the token (expired or revoked)" };
    const j = (await res.json().catch(() => ({}))) as Envelope<{ user?: { open_id?: string } }>;
    const id = j.data?.user?.open_id;
    const expected = auth.authorUrn.replace("tiktok:user:", "");
    if (!res.ok || !id) return { ok: false, detail: `TikTok user lookup failed (${res.status})` };
    return id === expected ? { ok: true, subject: id, detail: "Token accepted by TikTok" } : { ok: false, subject: id, detail: "Token belongs to a different TikTok account" };
  }

  /** Display API Query Videos (video.list). Needs the public post ID; a publish ID is resolved through Get Post Status. */
  async fetchPostMetrics(auth: ConnectionAuth, postId: string): Promise<PostMetrics & { views: number | null }> {
    let id = postId;
    if (!/^\d+$/.test(id)) {
      const st = await this.status(postId, auth.accessToken);
      const pub = st.publicaly_available_post_id?.[0];
      if (pub === undefined) throw new ProviderError("validation", "The TikTok post is not public yet, so it has no metrics");
      id = String(pub);
    }
    const data = await this.api<{ videos?: { id: string; view_count?: number; like_count?: number; comment_count?: number; share_count?: number }[] }>(
      "/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count", auth.accessToken, { filters: { video_ids: [id] } });
    const v = data.videos?.find((x) => String(x.id) === id);
    if (!v) throw new ProviderError("validation", "Video not found for this TikTok account");
    const n = (x?: number) => (typeof x === "number" ? x : null);
    return { impressions: null, membersReached: null, clicks: null, views: n(v.view_count), reactions: n(v.like_count), comments: n(v.comment_count), reshares: n(v.share_count) };
  }
}
