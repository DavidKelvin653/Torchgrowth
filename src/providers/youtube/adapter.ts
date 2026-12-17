import fs from "node:fs";
import { DateTime } from "luxon";
import { AppError } from "@/lib/errors";
import { consumeQuota } from "@/lib/quota";
import { youtubeAnalyticsBase, youtubeApiBase, youtubeUploadBase } from "../oauth";
import {
  ProviderError, type ConnectionAuth, type ConnectionCheck, type MediaStatus, type PostMetrics, type ProviderCapabilities,
  type PublicationReceipt, type PublishingProvider, type PublishInput,
} from "../types";

/**
 * YouTube Data API v3 + YouTube Analytics API v2 adapter. Endpoints, parameters and field names are
 * taken from Google's official API discovery documents (youtube/v3 revision 20261216, youtubeAnalytics/v2).
 * Quota unit costs are NOT in the discovery documents; the defaults below are deliberately conservative
 * and configurable (see docs/youtube-integration.md).
 */
export const YT_COST = { insert: 1600, thumbnail: 50, list: 1 } as const;
const CHUNK = 8 * 1024 * 1024; // multiple of 256 KiB, as resumable uploads require

export type YouTubeOptions = {
  title: string;
  privacyStatus: "public" | "unlisted" | "private";
  madeForKids: boolean;
  format: "short" | "video";
  categoryId?: string;
  tags?: string[];
  containsSyntheticMedia?: boolean;
  thumbnailAssetId?: string;
};

export function validateYouTubeOptions(o: Partial<YouTubeOptions>, video?: { width: number | null; height: number | null; durationMs: number | null }): string[] {
  const errors: string[] = [];
  const title = (o.title ?? "").trim();
  if (!title) errors.push("YouTube title is required");
  if ([...title].length > 100) errors.push("YouTube title must be 100 characters or fewer");
  if (/[<>]/.test(title)) errors.push("YouTube titles cannot contain < or >");
  if (!["public", "unlisted", "private"].includes(o.privacyStatus ?? "")) errors.push("Choose public, unlisted or private");
  if (typeof o.madeForKids !== "boolean") errors.push("Declare whether the video is made for kids (required by YouTube)");
  const tagLen = (o.tags ?? []).reduce((n, t) => n + t.length + (t.includes(" ") ? 2 : 0) + 1, 0);
  if (tagLen > 500) errors.push("YouTube tags must total 500 characters or fewer");
  if (o.format === "short" && video) {
    if (video.durationMs !== null && video.durationMs > 180_000) errors.push("Shorts must be 3 minutes or shorter");
    if (video.width !== null && video.height !== null && video.width > video.height) errors.push("Shorts must be vertical or square");
  }
  return errors;
}

export function youtubeDescription(caption: string, hashtags: string[], url: string | null, opts: Record<string, unknown>) {
  const tags = hashtags.map((t) => "#" + t.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter((t) => t.length > 1);
  if (opts.format === "short" && !tags.some((t) => t.toLowerCase() === "#shorts")) tags.push("#Shorts");
  const parts = [caption.trim()];
  if (url && !caption.includes(url)) parts.push(url);
  if (tags.length) parts.push(tags.slice(0, 15).join(" "));
  return parts.join("\n\n").replace(/[<>]/g, "");
}

type GoogleError = { error?: { code?: number; message?: string; errors?: { reason?: string }[] } };

export class YouTubeAdapter implements PublishingProvider {
  /** chunkSize must be a multiple of 256 KiB (Google resumable upload rule); default 8 MiB. */
  constructor(private opts: { dailyQuota: number; fetchImpl?: typeof fetch; timeoutMs?: number; chunkSize?: number }) {
    if (opts.chunkSize !== undefined && (opts.chunkSize <= 0 || opts.chunkSize % (256 * 1024) !== 0)) throw new Error("chunkSize must be a positive multiple of 256 KiB");
  }
  private get f() { return this.opts.fetchImpl ?? fetch; }

  getCapabilities(): ProviderCapabilities {
    return {
      provider: "youtube", text: false, image: false, video: true, documents: false, analytics: true, readback: true, mediaInPublish: true,
      maxCommentaryChars: 5000, isMock: false,
      notes: [
        "Uploads via videos.insert (resumable). Shorts: vertical/square videos up to 3 minutes.",
        "Videos uploaded by an API project that has not passed Google's compliance audit are restricted to private viewing.",
        "Custom thumbnails require a verified YouTube channel.",
      ],
    };
  }

  formatText(caption: string, hashtags: string[], url: string | null, opts: Record<string, unknown>) {
    return youtubeDescription(caption, hashtags, url, opts);
  }

  private async classify(res: Response, phase: "safe" | "create"): Promise<never> {
    const j = (await res.json().catch(() => ({}))) as GoogleError;
    const reason = j.error?.errors?.[0]?.reason ?? "";
    const msg = `YouTube ${res.status}${reason ? ` (${reason})` : ""}: ${(j.error?.message ?? "").slice(0, 200)}`;
    if (res.status === 401) throw new ProviderError("auth", msg, 401);
    if (res.status === 403 && /quota|rateLimit|userRateLimit/i.test(reason)) throw new ProviderError("rate_limited", msg, 403, secondsUntilPacificMidnight());
    if (res.status === 403) throw new ProviderError("permission", msg, 403);
    if (res.status === 429) throw new ProviderError("rate_limited", msg, 429, Number(res.headers.get("retry-after")) || 60);
    if (res.status >= 400 && res.status < 500) throw new ProviderError("validation", msg, res.status);
    throw new ProviderError(phase === "create" ? "ambiguous" : "not_sent", msg, res.status);
  }

  private async req(url: string, init: RequestInit, phase: "safe" | "create" = "safe"): Promise<Response> {
    let res: Response;
    try {
      res = await this.f(url, { ...init, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 120_000), redirect: "error" });
    } catch (e) {
      throw new ProviderError(phase === "create" ? "ambiguous" : "not_sent", `Network error talking to YouTube: ${(e as Error).name}`);
    }
    return res;
  }

  private async quota(auth: ConnectionAuth, units: number) {
    try {
      await consumeQuota("youtube", auth.connectionId, units, this.opts.dailyQuota);
    } catch (e) {
      if (e instanceof AppError && e.code === "QUOTA_EXHAUSTED") throw new ProviderError("rate_limited", e.message, 429, secondsUntilPacificMidnight());
      throw e;
    }
  }

  async uploadMedia(): Promise<never> {
    throw new ProviderError("validation", "YouTube uploads happen in publish()");
  }
  async getMediaStatus(): Promise<MediaStatus> {
    return { state: "AVAILABLE" };
  }

  async publish(input: PublishInput): Promise<PublicationReceipt> {
    const o = (input.platformOptions ?? {}) as Partial<YouTubeOptions>;
    const video = input.files?.main;
    if (!video || !video.kind.includes("video")) throw new ProviderError("validation", "A YouTube post needs a video");
    const problems = validateYouTubeOptions(o, video);
    if (problems.length) throw new ProviderError("validation", problems.join("; "));
    if (Buffer.byteLength(input.commentary, "utf8") > 5000) throw new ProviderError("validation", "YouTube description must be 5000 bytes or fewer");
    await this.quota(input.auth, YT_COST.insert + (input.files?.thumbnail ? YT_COST.thumbnail : 0) + YT_COST.list);

    // 1) Start a resumable session (safe: no video exists until the upload completes).
    const meta = {
      snippet: { title: o.title!.trim(), description: input.commentary, tags: o.tags ?? [], categoryId: o.categoryId ?? "22" },
      status: { privacyStatus: o.privacyStatus, selfDeclaredMadeForKids: o.madeForKids, containsSyntheticMedia: Boolean(o.containsSyntheticMedia), embeddable: true, license: "youtube" },
    };
    const init = await this.req(`${youtubeUploadBase()}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
      method: "POST",
      headers: { Authorization: `Bearer ${input.auth.accessToken}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": video.mime, "X-Upload-Content-Length": String(video.byteSize) },
      body: JSON.stringify(meta),
    });
    if (!init.ok) await this.classify(init, "safe");
    const session = init.headers.get("location");
    if (!session) throw new ProviderError("not_sent", "YouTube did not return an upload session");
    assertGoogleUploadUrl(session);

    // 2) Upload in chunks. Only the final chunk can create the video.
    const created = await this.uploadChunks(session, video.path, video.byteSize, video.mime);
    const videoId = created.id;
    const warnings: string[] = [];

    // 3) Custom thumbnail (best effort: requires a verified channel).
    if (input.files?.thumbnail) {
      try {
        const img = await fs.promises.readFile(input.files.thumbnail.path);
        const t = await this.req(`${youtubeUploadBase()}/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
          method: "POST", headers: { Authorization: `Bearer ${input.auth.accessToken}`, "Content-Type": input.files.thumbnail.mime }, body: img,
        });
        if (!t.ok) warnings.push(`Custom thumbnail not applied (YouTube ${t.status}); custom thumbnails need a verified channel`);
      } catch (e) {
        warnings.push(`Custom thumbnail not applied: ${(e as Error).message}`);
      }
    }

    // 4) Read back the video to verify it exists on this channel and report the effective privacy.
    let readbackVerified = false;
    try {
      const r = await this.req(`${youtubeApiBase()}/youtube/v3/videos?part=status,snippet&id=${encodeURIComponent(videoId)}`, { headers: { Authorization: `Bearer ${input.auth.accessToken}` } });
      if (r.ok) {
        const j = (await r.json()) as { items?: { snippet?: { channelId?: string }; status?: { privacyStatus?: string; uploadStatus?: string } }[] };
        const item = j.items?.[0];
        const channel = input.auth.authorUrn.replace("youtube:channel:", "");
        if (item && item.snippet?.channelId === channel) {
          readbackVerified = true;
          if (item.status?.privacyStatus && item.status.privacyStatus !== o.privacyStatus)
            warnings.push(`YouTube set the video to "${item.status.privacyStatus}" (requested "${o.privacyStatus}"). Unaudited API projects can only upload private videos.`);
        }
      }
    } catch {
      /* read-back is best effort; the upload response already proved acceptance */
    }
    return {
      providerPostId: videoId, httpStatus: created.status, readbackVerified, warnings,
      permalink: o.format === "short" ? `https://www.youtube.com/shorts/${videoId}` : `https://www.youtube.com/watch?v=${videoId}`,
    };
  }

  /**
   * Resumable upload. A lost response on the final chunk is resolved by asking YouTube for the
   * session status ("bytes *\/total"): 200/201 means created (success), 308 means not created (safe).
   */
  private async uploadChunks(session: string, path: string, size: number, mime: string): Promise<{ id: string; status: number }> {
    const fh = await fs.promises.open(path, "r");
    try {
      let offset = 0;
      while (offset < size) {
        const end = Math.min(offset + (this.opts.chunkSize ?? CHUNK), size) - 1;
        const len = end - offset + 1;
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, offset);
        const final = end === size - 1;
        let res: Response | null = null;
        try {
          // redirect "manual": YouTube answers 308 "Resume Incomplete", which fetch would otherwise treat as a redirect.
          res = await this.f(session, { method: "PUT", headers: { "Content-Type": mime, "Content-Range": `bytes ${offset}-${end}/${size}` }, body: buf, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 300_000), redirect: "manual" });
        } catch {
          res = null;
        }
        if (!res || res.status >= 500) {
          // Unknown result: ask the session where it stands.
          const st = await this.sessionStatus(session, size);
          if (st.done) return st.done;
          if (!final || st.received !== null) {
            if (st.received === null) throw new ProviderError("not_sent", "Upload interrupted before completion; no video was created");
            offset = st.received;
            continue;
          }
          throw new ProviderError("not_sent", "Upload interrupted before completion; no video was created");
        }
        if (res.status === 308) {
          const range = res.headers.get("range");
          offset = range ? Number(range.split("-")[1]) + 1 : end + 1;
          continue;
        }
        if (res.ok) {
          const j = (await res.json().catch(() => ({}))) as { id?: string };
          if (!j.id) throw new ProviderError("ambiguous", "YouTube finished the upload but returned no video ID");
          return { id: j.id, status: res.status };
        }
        await this.classify(res, final ? "create" : "safe");
      }
      throw new ProviderError("ambiguous", "Upload loop ended without a YouTube response");
    } finally {
      await fh.close();
    }
  }

  private async sessionStatus(session: string, size: number): Promise<{ done?: { id: string; status: number }; received: number | null }> {
    let res: Response;
    try {
      res = await this.f(session, { method: "PUT", headers: { "Content-Range": `bytes */${size}` }, signal: AbortSignal.timeout(60_000), redirect: "manual" });
    } catch {
      throw new ProviderError("ambiguous", "Could not confirm the upload status with YouTube; check YouTube Studio before resending");
    }
    if (res.ok) {
      const j = (await res.json().catch(() => ({}))) as { id?: string };
      if (j.id) return { done: { id: j.id, status: res.status }, received: size };
      throw new ProviderError("ambiguous", "YouTube reports the upload complete but returned no video ID");
    }
    if (res.status === 308) {
      const range = res.headers.get("range");
      return { received: range ? Number(range.split("-")[1]) + 1 : 0 };
    }
    if (res.status === 404 || res.status === 410) return { received: null }; // session gone: nothing was created
    throw new ProviderError("ambiguous", `Could not confirm upload status (YouTube ${res.status}); check YouTube Studio before resending`);
  }

  async checkConnection(auth: ConnectionAuth): Promise<ConnectionCheck> {
    await this.quota(auth, YT_COST.list);
    const r = await this.req(`${youtubeApiBase()}/youtube/v3/channels?part=id&mine=true`, { headers: { Authorization: `Bearer ${auth.accessToken}` } });
    if (r.status === 401) return { ok: false, detail: "Google rejected the token (revoked or expired)" };
    if (!r.ok) await this.classify(r, "safe");
    const j = (await r.json()) as { items?: { id: string }[] };
    const id = j.items?.[0]?.id;
    if (id !== auth.authorUrn.replace("youtube:channel:", "")) return { ok: false, subject: id, detail: "Token now belongs to a different YouTube channel" };
    return { ok: true, subject: id, detail: "Token accepted by YouTube" };
  }

  /** Data API statistics (views, likes, comments) + Analytics API retention metrics. Missing values stay null. */
  async fetchPostMetrics(auth: ConnectionAuth, videoId: string): Promise<PostMetrics & { views: number | null; avgViewDurationS: number | null; avgViewPct: number | null; watchMinutes: number | null }> {
    await this.quota(auth, YT_COST.list);
    const s = await this.req(`${youtubeApiBase()}/youtube/v3/videos?part=statistics,snippet&id=${encodeURIComponent(videoId)}`, { headers: { Authorization: `Bearer ${auth.accessToken}` } });
    if (!s.ok) await this.classify(s, "safe");
    const sj = (await s.json()) as { items?: { statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }; snippet?: { publishedAt?: string } }[] };
    const it = sj.items?.[0];
    if (!it) throw new ProviderError("validation", "Video not found on YouTube (deleted or private to another channel)");
    const n = (v?: string) => (v === undefined ? null : Number(v));
    const out = { impressions: null, membersReached: null, clicks: null, reactions: n(it.statistics?.likeCount), comments: n(it.statistics?.commentCount), reshares: null as number | null,
      views: n(it.statistics?.viewCount), avgViewDurationS: null as number | null, avgViewPct: null as number | null, watchMinutes: null as number | null };
    const start = (it.snippet?.publishedAt ?? new Date().toISOString()).slice(0, 10);
    const end = DateTime.utc().toISODate()!;
    const params = new URLSearchParams({ ids: "channel==MINE", startDate: start, endDate: end < start ? start : end, metrics: "views,shares,averageViewDuration,averageViewPercentage,estimatedMinutesWatched", filters: `video==${videoId}` });
    const a = await this.req(`${youtubeAnalyticsBase()}/v2/reports?${params}`, { headers: { Authorization: `Bearer ${auth.accessToken}` } });
    if (a.ok) {
      const aj = (await a.json()) as { columnHeaders?: { name: string }[]; rows?: number[][] };
      const row = aj.rows?.[0];
      if (row && aj.columnHeaders) {
        const col = (name: string) => { const i = aj.columnHeaders!.findIndex((h) => h.name === name); return i >= 0 && row[i] !== undefined ? Number(row[i]) : null; };
        out.reshares = col("shares");
        out.avgViewDurationS = col("averageViewDuration");
        out.avgViewPct = col("averageViewPercentage");
        out.watchMinutes = col("estimatedMinutesWatched");
      }
    }
    return out;
  }
}

export function assertGoogleUploadUrl(url: string) {
  const u = new URL(url);
  const testHost = process.env.NODE_ENV !== "production" && process.env.YOUTUBE_UPLOAD_BASE_OVERRIDE ? new URL(process.env.YOUTUBE_UPLOAD_BASE_OVERRIDE).host : null;
  if (!(u.protocol === "https:" && /(^|\.)googleapis\.com$/.test(u.hostname)) && u.host !== testHost) throw new ProviderError("not_sent", `Refusing upload session on unexpected host ${u.hostname}`);
}

function secondsUntilPacificMidnight() {
  const now = DateTime.now().setZone("America/Los_Angeles");
  return Math.max(60, Math.ceil(now.plus({ days: 1 }).startOf("day").diff(now, "seconds").seconds));
}
