import { env } from "@/lib/env";
import { publicMediaUrl } from "@/lib/signed-media";
import { facebookGraphBase, facebookVersion, instagramGraphBase, instagramVersion, withAppSecretProof } from "../oauth";
import {
  ProviderError, type ConnectionAuth, type ConnectionCheck, type LocalFile, type MediaStatus, type PostMetrics, type ProviderCapabilities,
  type PublicationReceipt, type PublishingProvider, type PublishInput,
} from "../types";

/**
 * Instagram API with Instagram Login (host graph.instagram.com, author `instagram:user:<id>`) or with Facebook Login
 * for Business / Unified Login (host graph.facebook.com, author `instagram:fb:<id>`, Page or system-user token). The
 * publishing, insights and comment endpoints are the same on both hosts. Flow and field names are taken from Meta's
 * "Publish Content" guide and the IG User Media / Media Publish / Content Publishing Limit / IG Media Insights
 * references:
 *   1. POST /{ig-id}/media            (image_url | video_url + media_type=REELS | is_carousel_item | media_type=CAROUSEL + children)
 *   2. GET  /{container}?fields=status_code   (EXPIRED | ERROR | FINISHED | IN_PROGRESS | PUBLISHED)
 *   3. POST /{ig-id}/media_publish     (creation_id)  <- the only step that can create a post
 *   4. GET  /{media-id}?fields=id,permalink,media_type,timestamp,username  (read-back)
 * Meta fetches media from a public URL, so assets are served through short-lived signed URLs.
 */
export type InstagramOptions = {
  mediaType: "IMAGE" | "REELS" | "CAROUSEL";
  /** Reels only: also show the reel in the main feed. */
  shareToFeed?: boolean;
  /** Single images and carousel images only (Meta: not supported for Reels). */
  altText?: string;
  /** Reels cover image (JPEG served from a signed URL). */
  thumbnailAssetId?: string;
  /** Carousel: additional items after the post's main media (2–20 items in total). */
  carouselAssetIds?: string[];
  /** Reels/video: frame (ms) used as the cover when no cover image is given. */
  thumbOffsetMs?: number;
};

export const IG_LIMITS = { caption: 2200, hashtags: 30, mentions: 20, carouselMax: 20, imageBytes: 8 * 1024 * 1024, videoBytes: 300 * 1024 * 1024, reelMinMs: 3000, reelMaxMs: 15 * 60_000, altText: 1000 } as const;

type Media = { kind: string; width: number | null; height: number | null; durationMs: number | null; byteSize?: number | null };

export function validateInstagramOptions(o: Partial<InstagramOptions>, main: Media | null, items: Media[] = []): string[] {
  const errors: string[] = [];
  const checkImage = (m: Media, label: string) => {
    if (m.width && m.height) {
      const r = m.width / m.height;
      if (r < 0.8 - 1e-3 || r > 1.91 + 1e-3) errors.push(`${label}: Instagram images must be between 4:5 (portrait) and 1.91:1 (landscape); this one is ${m.width}×${m.height}`);
    }
    if (m.byteSize && m.byteSize > IG_LIMITS.imageBytes) errors.push(`${label}: images must be 8 MB or smaller`);
  };
  const checkVideo = (m: Media, label: string) => {
    if (m.durationMs !== null && m.durationMs < IG_LIMITS.reelMinMs) errors.push(`${label}: Reels must be at least 3 seconds long`);
    if (m.durationMs !== null && m.durationMs > IG_LIMITS.reelMaxMs) errors.push(`${label}: Reels must be 15 minutes or shorter`);
    if (m.byteSize && m.byteSize > IG_LIMITS.videoBytes) errors.push(`${label}: videos must be 300 MB or smaller`);
  };
  if (!main) return ["Instagram posts need an image or a video"];
  const isVideo = (m: Media) => m.kind.includes("video");
  if (o.mediaType === "IMAGE") {
    if (isVideo(main)) errors.push("An Instagram image post needs an image (use Reel for videos)");
    else checkImage(main, "Image");
  } else if (o.mediaType === "REELS") {
    if (!isVideo(main)) errors.push("A Reel needs a video");
    else checkVideo(main, "Reel");
    if (o.altText) errors.push("Instagram does not support alt text on Reels");
  } else if (o.mediaType === "CAROUSEL") {
    const all = [main, ...items];
    if (all.length < 2) errors.push("A carousel needs at least 2 items");
    if (all.length > IG_LIMITS.carouselMax) errors.push("A carousel can have at most 20 items");
    all.forEach((m, i) => (isVideo(m) ? checkVideo(m, `Item ${i + 1}`) : checkImage(m, `Item ${i + 1}`)));
  } else errors.push("Choose image, Reel or carousel");
  if (o.mediaType !== "CAROUSEL" && items.length) errors.push("Only carousels take extra items");
  if (o.mediaType !== "REELS" && (o.shareToFeed !== undefined || o.thumbnailAssetId || o.thumbOffsetMs !== undefined)) errors.push("Cover and feed sharing settings apply to Reels only");
  if (o.altText && [...o.altText].length > IG_LIMITS.altText) errors.push("Alt text must be 1000 characters or fewer");
  return errors;
}

/** Caption = text + link (shown as plain text: Instagram captions are not clickable) + up to 30 hashtags. */
export function instagramCaption(caption: string, hashtags: string[], url: string | null) {
  const tags = [...new Set(hashtags.map((t) => "#" + t.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter((t) => t.length > 1))].slice(0, IG_LIMITS.hashtags);
  const parts = [caption.trim()];
  if (url && !caption.includes(url)) parts.push(url);
  if (tags.length) parts.push(tags.join(" "));
  return parts.join("\n\n");
}

export function captionProblems(text: string): string[] {
  const p: string[] = [];
  if ([...text].length > IG_LIMITS.caption) p.push(`Instagram captions are limited to 2200 characters (this one has ${[...text].length})`);
  if ((text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length > IG_LIMITS.hashtags) p.push("Instagram allows at most 30 hashtags");
  if ((text.match(/(^|\s)@[A-Za-z0-9_.]+/g) ?? []).length > IG_LIMITS.mentions) p.push("Instagram allows at most 20 @mentions");
  return p;
}

/** Placeholder replaced by the connection's Graph host when the request is sent. */
const HOST = "graph-host:";
type GraphError = { error?: { message?: string; type?: string; code?: number; error_subcode?: number; fbtrace_id?: string; is_transient?: boolean } };
type Phase = "safe" | "create";
type ContainerStatus = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";

export class InstagramAdapter implements PublishingProvider {
  /** Meta recommends polling container status once per minute for at most 5 minutes. */
  constructor(private opts: { fetchImpl?: typeof fetch; timeoutMs?: number; pollIntervalMs?: number; maxPolls?: number; sleep?: (ms: number) => Promise<void> } = {}) {}
  private get f() { return this.opts.fetchImpl ?? fetch; }
  private sleep(ms: number) { return this.opts.sleep ? this.opts.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms)); }

  getCapabilities(): ProviderCapabilities {
    return {
      provider: "instagram", text: false, image: true, video: true, documents: false, analytics: true, readback: true, mediaInPublish: true,
      maxCommentaryChars: IG_LIMITS.caption, isMock: false,
      notes: [
        "Professional (Business or Creator) Instagram accounts only.",
        "Images must be JPEG between 4:5 and 1.91:1; Torch converts PNG/WebP to JPEG when serving them to Meta.",
        "Meta downloads media from a public HTTPS URL, so the app must run on a public HTTPS address.",
        "Accounts are limited to 50 API-published posts per 24 hours (carousels count once).",
        "Links in captions are not clickable on Instagram.",
      ],
    };
  }

  formatText(caption: string, hashtags: string[], url: string | null) {
    return instagramCaption(caption, hashtags, url);
  }

  private igId(auth: ConnectionAuth) {
    const m = /^instagram:(user|fb):(\d{5,25})$/.exec(auth.authorUrn);
    if (!m) throw new ProviderError("validation", "Connected Instagram account ID is invalid; reconnect Instagram");
    this.fbTokens[m[1] === "fb" ? "add" : "delete"](auth.accessToken);
    return m[2]!;
  }
  /**
   * Tokens of Facebook-Login connections (host graph.facebook.com). Keyed by token rather than stored as instance
   * state, so concurrent calls for different connections never share a host. Held in memory only, never logged.
   */
  private fbTokens = new Set<string>();
  private isFb(auth: ConnectionAuth) { return auth.authorUrn.startsWith("instagram:fb:"); }
  private url(path: string, params: Record<string, string> = {}) {
    const q = new URLSearchParams(params).toString();
    return `${HOST}/${path}${q ? `?${q}` : ""}`;
  }
  private resolve(url: string, token: string) {
    const base = this.fbTokens.has(token) ? `${facebookGraphBase()}/${facebookVersion()}` : `${instagramGraphBase()}/${instagramVersion()}`;
    const full = url.startsWith(HOST) ? base + url.slice(HOST.length) : url;
    return this.fbTokens.has(token) ? withAppSecretProof(full, token) : full;
  }

  private async classify(res: Response, phase: Phase): Promise<never> {
    const j = (await res.json().catch(() => ({}))) as GraphError;
    const e = j.error ?? {};
    const msg = `Instagram ${res.status}${e.code ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ""})` : ""}: ${(e.message ?? "").slice(0, 200)}`;
    const code = e.code ?? 0;
    if (res.status === 401 || code === 190 || code === 102) throw new ProviderError("auth", msg, res.status, undefined, e.fbtrace_id);
    if ([4, 17, 32, 613, 9].includes(code) || res.status === 429) throw new ProviderError("rate_limited", msg, res.status, 3600, e.fbtrace_id);
    if (code === 10 || (code >= 200 && code <= 299) || res.status === 403) throw new ProviderError("permission", msg, res.status, undefined, e.fbtrace_id);
    if (res.status >= 400 && res.status < 500 && !e.is_transient) throw new ProviderError("validation", msg, res.status, undefined, e.fbtrace_id);
    throw new ProviderError(phase === "create" ? "ambiguous" : "not_sent", msg, res.status, undefined, e.fbtrace_id);
  }

  private async call(url: string, init: RequestInit & { token: string }, phase: Phase = "safe"): Promise<Record<string, unknown>> {
    const { token, ...rest } = init;
    let res: Response;
    try {
      res = await this.f(this.resolve(url, token), { ...rest, headers: { ...(rest.headers ?? {}), Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 60_000), redirect: "error" });
    } catch (e) {
      throw new ProviderError(phase === "create" ? "ambiguous" : "not_sent", `Network error talking to Instagram: ${(e as Error).name}`);
    }
    if (!res.ok) await this.classify(res, phase);
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  }

  private post(path: string, token: string, body: Record<string, string>, phase: Phase = "safe") {
    return this.call(this.url(path), { method: "POST", token, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) }, phase);
  }

  async uploadMedia(): Promise<never> {
    throw new ProviderError("validation", "Instagram media is attached during publish()");
  }
  async getMediaStatus(): Promise<MediaStatus> {
    return { state: "AVAILABLE" };
  }

  private mediaUrl(f: LocalFile) {
    // Meta accepts JPEG only for images: the signed route converts other formats on the fly.
    const u = publicMediaUrl(f.assetId);
    return f.kind.includes("image") && f.mime !== "image/jpeg" ? `${u}.jpg` : u;
  }

  private assertPublicBase() {
    const base = new URL(env().APP_BASE_URL);
    const testing = env().NODE_ENV !== "production" && Boolean(process.env.INSTAGRAM_API_BASE_OVERRIDE || process.env.FACEBOOK_API_BASE_OVERRIDE);
    if (!testing && (base.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.|0\.0\.0\.0)/.test(base.hostname)))
      throw new ProviderError("validation", "Instagram downloads media from a public HTTPS address. Set APP_BASE_URL to the app's public https:// URL before publishing to Instagram.");
  }

  private async createContainer(igId: string, token: string, f: LocalFile, extra: Record<string, string>) {
    const isVideo = f.kind.includes("video");
    const body: Record<string, string> = { ...(isVideo ? { video_url: this.mediaUrl(f) } : { image_url: this.mediaUrl(f) }), ...extra };
    const j = await this.post(`${igId}/media`, token, body);
    const id = String(j.id ?? "");
    if (!/^\d+$/.test(id)) throw new ProviderError("not_sent", "Instagram did not return a media container ID");
    return id;
  }

  private async containerStatus(id: string, token: string): Promise<{ status: ContainerStatus | string; detail?: string }> {
    const j = await this.call(this.url(id, { fields: "status_code,status" }), { token });
    return { status: String(j.status_code ?? ""), detail: typeof j.status === "string" ? j.status : undefined };
  }

  /** Waits until a container is FINISHED. Nothing is published yet, so every failure here is "not sent". */
  private async waitReady(id: string, token: string) {
    const polls = this.opts.maxPolls ?? 6;
    for (let i = 0; i < polls; i++) {
      const s = await this.containerStatus(id, token);
      if (s.status === "FINISHED") return;
      if (s.status === "PUBLISHED") throw new ProviderError("ambiguous", "Instagram reports this container as already published");
      if (s.status === "ERROR") throw new ProviderError("validation", `Instagram could not process the media${s.detail ? `: ${s.detail.slice(0, 200)}` : ""}. Check the format against Instagram's specifications.`);
      if (s.status === "EXPIRED") throw new ProviderError("not_sent", "The Instagram media container expired before publishing");
      if (i < polls - 1) await this.sleep(this.opts.pollIntervalMs ?? 60_000);
    }
    throw new ProviderError("not_sent", "Instagram is still processing the media; nothing was published. It will be retried.");
  }

  async publish(input: PublishInput): Promise<PublicationReceipt> {
    const o = (input.platformOptions ?? {}) as Partial<InstagramOptions>;
    const main = input.files?.main;
    const items = input.files?.items ?? [];
    const problems = [...validateInstagramOptions(o, main ?? null, items), ...captionProblems(input.commentary)];
    if (problems.length) throw new ProviderError("validation", problems.join("; "));
    this.assertPublicBase();
    const token = input.auth.accessToken;
    const igId = this.igId(input.auth);

    // 0) Respect the account's publishing limit (Content Publishing Limit endpoint; safe read).
    const lim = await this.call(this.url(`${igId}/content_publishing_limit`, { fields: "quota_usage,config" }), { token });
    const row = (Array.isArray(lim.data) ? lim.data[0] : lim) as { quota_usage?: number; config?: { quota_total?: number } } | undefined;
    if (row && typeof row.quota_usage === "number" && typeof row.config?.quota_total === "number" && row.quota_usage >= row.config.quota_total)
      throw new ProviderError("rate_limited", `Instagram publishing limit reached (${row.quota_usage}/${row.config.quota_total} in 24 hours)`, 429, 3600);

    // 1) Containers (safe: a container is not a post).
    let creationId: string;
    if (o.mediaType === "CAROUSEL") {
      const children: string[] = [];
      for (const f of [main!, ...items]) {
        const extra: Record<string, string> = { is_carousel_item: "true", ...(f.kind.includes("video") ? { media_type: "VIDEO" } : {}) };
        if (!f.kind.includes("video") && o.altText && f === main) extra.alt_text = o.altText;
        const c = await this.createContainer(igId, token, f, extra);
        await this.waitReady(c, token);
        children.push(c);
      }
      const j = await this.post(`${igId}/media`, token, { media_type: "CAROUSEL", children: children.join(","), caption: input.commentary });
      creationId = String(j.id ?? "");
      if (!/^\d+$/.test(creationId)) throw new ProviderError("not_sent", "Instagram did not return a carousel container ID");
    } else if (o.mediaType === "REELS") {
      const extra: Record<string, string> = { media_type: "REELS", caption: input.commentary };
      if (o.shareToFeed !== undefined) extra.share_to_feed = String(o.shareToFeed);
      if (input.files?.thumbnail) extra.cover_url = this.mediaUrl(input.files.thumbnail);
      else if (o.thumbOffsetMs !== undefined) extra.thumb_offset = String(o.thumbOffsetMs);
      creationId = await this.createContainer(igId, token, main!, extra);
    } else {
      creationId = await this.createContainer(igId, token, main!, { caption: input.commentary, ...(o.altText ? { alt_text: o.altText } : {}) });
    }
    await this.waitReady(creationId, token);

    // 2) Publish: the only step that creates a post. On an unclear result, ask the container where it stands.
    let mediaId: string;
    try {
      const j = await this.post(`${igId}/media_publish`, token, { creation_id: creationId }, "create");
      mediaId = String(j.id ?? "");
      if (!/^\d+$/.test(mediaId)) throw new ProviderError("ambiguous", "Instagram accepted the publish call but returned no media ID");
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "ambiguous") {
        const s = await this.containerStatus(creationId, token).catch(() => null);
        if (s?.status === "FINISHED") throw new ProviderError("not_sent", `${e.message}. The container is still unpublished, so nothing was posted.`);
        throw new ProviderError("ambiguous", `${e.message}. ${s?.status === "PUBLISHED" ? "Instagram reports the post as published; check the account and record it manually." : "Check the Instagram account before resending."}`);
      }
      throw e;
    }

    // 3) Read back.
    let permalink: string | undefined;
    let readbackVerified = false;
    try {
      const m = await this.call(this.url(mediaId, { fields: "id,permalink,media_type,timestamp,username" }), { token });
      if (String(m.id) === mediaId && typeof m.permalink === "string" && /^https:\/\/(www\.)?instagram\.com\//.test(m.permalink)) {
        permalink = m.permalink;
        readbackVerified = true;
      }
    } catch {
      /* best effort; the publish response already proved acceptance */
    }
    return { providerPostId: mediaId, httpStatus: 200, permalink, readbackVerified, warnings: readbackVerified ? [] : ["Published, but the post could not be read back yet"] };
  }

  async checkConnection(auth: ConnectionAuth): Promise<ConnectionCheck> {
    const igId = this.igId(auth);
    try {
      // Facebook-Login tokens belong to a Page or system user, so ask for the IG user itself; Instagram-Login tokens use /me.
      const j = await this.call(this.isFb(auth) ? this.url(igId, { fields: "id,username" }) : this.url("me", { fields: "user_id,username" }), { token: auth.accessToken });
      const id = String(j.user_id ?? j.id ?? "");
      if (id !== igId) return { ok: false, subject: id, detail: "Token now belongs to a different Instagram account" };
      return { ok: true, subject: id, detail: "Token accepted by Instagram" };
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "auth") return { ok: false, detail: "Instagram rejected the token (expired or revoked)" };
      throw e;
    }
  }

  /**
   * IG Media Insights. impressions is deprecated for media created after 2 July 2024 and is left null.
   * Unavailable metrics stay null (the API returns an empty set rather than 0). Data can lag up to 48 hours.
   */
  async fetchPostMetrics(auth: ConnectionAuth, mediaId: string): Promise<PostMetrics & { views: number | null; saves: number | null; avgViewDurationS: number | null }> {
    this.igId(auth);
    const token = auth.accessToken;
    const m = await this.call(this.url(mediaId, { fields: "id,media_type,media_product_type,like_count,comments_count" }), { token });
    const out = { impressions: null as number | null, membersReached: null as number | null, reactions: num(m.like_count), comments: num(m.comments_count), reshares: null as number | null, clicks: null as number | null,
      views: null as number | null, saves: null as number | null, avgViewDurationS: null as number | null };
    const read = async (metrics: string[]) => {
      try {
        const j = await this.call(this.url(`${mediaId}/insights`, { metric: metrics.join(",") }), { token });
        const vals: Record<string, number> = {};
        for (const d of (j.data ?? []) as { name: string; values?: { value?: number }[]; total_value?: { value?: number } }[]) {
          const v = d.total_value?.value ?? d.values?.[0]?.value;
          if (typeof v === "number") vals[d.name] = v;
        }
        return vals;
      } catch (e) {
        if (e instanceof ProviderError && (e.kind === "validation" || e.kind === "permission")) return null;
        throw e;
      }
    };
    const v = (await read(["reach", "likes", "comments", "shares", "saved", "views"])) ?? (await read(["reach", "likes", "comments", "saved"])) ?? {};
    out.membersReached = v.reach ?? null;
    out.reactions = v.likes ?? out.reactions;
    out.comments = v.comments ?? out.comments;
    out.reshares = v.shares ?? null;
    out.saves = v.saved ?? null;
    out.views = v.views ?? null;
    if (m.media_product_type === "REELS" || m.media_type === "VIDEO") {
      const r = await read(["ig_reels_avg_watch_time"]);
      if (r?.ig_reels_avg_watch_time !== undefined) out.avgViewDurationS = r.ig_reels_avg_watch_time / 1000;
    }
    return out;
  }

  /** Recent comments on a post (instagram_business_manage_comments, or instagram_manage_comments via Facebook Login). */
  async listComments(auth: ConnectionAuth, mediaId: string): Promise<{ id: string; text: string; timestamp?: string; username?: string; hidden?: boolean }[]> {
    this.igId(auth);
    if (!/^\d+$/.test(mediaId)) throw new ProviderError("validation", "Invalid Instagram media ID");
    const j = await this.call(this.url(`${mediaId}/comments`, { fields: "id,text,timestamp,username,hidden" }), { token: auth.accessToken });
    return ((j.data ?? []) as { id: string; text?: string; timestamp?: string; username?: string; hidden?: boolean }[]).filter((c) => c.id && c.text)
      .map((c) => ({ id: String(c.id), text: String(c.text), timestamp: c.timestamp, username: c.username, hidden: c.hidden }));
  }

  /** Reply publicly to a comment (POST /{ig-comment-id}/replies). Callers must have the owner's approval first. */
  async replyToComment(auth: ConnectionAuth, commentId: string, message: string): Promise<{ id: string }> {
    this.igId(auth);
    if (!/^\d+$/.test(commentId)) throw new ProviderError("validation", "Invalid Instagram comment ID");
    const text = message.trim();
    if (!text || [...text].length > IG_LIMITS.caption) throw new ProviderError("validation", "Replies must be 1–2200 characters");
    const j = await this.post(`${commentId}/replies`, auth.accessToken, { message: text }, "create");
    const id = String(j.id ?? "");
    if (!/^\d+$/.test(id)) throw new ProviderError("ambiguous", "Instagram accepted the reply but returned no ID; check the post before replying again");
    return { id };
  }

  /** Hide or unhide a comment (POST /{ig-comment-id} hide=true|false). */
  async setCommentHidden(auth: ConnectionAuth, commentId: string, hide: boolean): Promise<boolean> {
    this.igId(auth);
    if (!/^\d+$/.test(commentId)) throw new ProviderError("validation", "Invalid Instagram comment ID");
    const j = await this.post(commentId, auth.accessToken, { hide: String(hide) });
    return j.success === true;
  }
}

function num(x: unknown): number | null {
  return typeof x === "number" ? x : typeof x === "string" && /^\d+$/.test(x) ? Number(x) : null;
}
