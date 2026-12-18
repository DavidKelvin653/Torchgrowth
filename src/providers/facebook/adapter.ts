import { env } from "@/lib/env";
import { publicMediaUrl } from "@/lib/signed-media";
import { facebookGraphBase, facebookVersion, facebookVideoBase, withAppSecretProof } from "../oauth";
import {
  ProviderError, type ConnectionAuth, type ConnectionCheck, type LocalFile, type MediaStatus, type PostMetrics, type ProviderCapabilities,
  type PublicationReceipt, type PublishingProvider, type PublishInput,
} from "../types";

/**
 * Facebook Pages (Graph API; Meta Pages API "Posts", Video API "Publishing", page/videos reference, Page Insights docs):
 *   text  → POST /{page-id}/feed    { message }                 → { id: page_post_id }
 *   photo → POST /{page-id}/photos  { url, caption }            → { id: photo_id, post_id }
 *   video → POST graph-video /{page-id}/videos { file_url, description, title } → { id: video_id }
 *   read-back → GET /{id}?fields=id,permalink_url
 * Meta fetches media from a public URL (signed, ≤1 h). The create call is the only step that can post.
 */
export type FacebookOptions = { videoTitle?: string };

type GraphError = { error?: { message?: string; code?: number; error_subcode?: number; fbtrace_id?: string; is_transient?: boolean } };
type Phase = "safe" | "create";

export function facebookText(caption: string, hashtags: string[], url: string | null) {
  const tags = [...new Set(hashtags.map((t) => "#" + t.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter((t) => t.length > 1))].slice(0, 10);
  return [caption.trim(), url && !caption.includes(url) ? url : "", tags.join(" ")].filter(Boolean).join("\n\n");
}

export class FacebookAdapter implements PublishingProvider {
  constructor(private opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}) {}
  private get f() { return this.opts.fetchImpl ?? fetch; }

  getCapabilities(): ProviderCapabilities {
    return {
      provider: "facebook", text: true, image: true, video: true, documents: false, analytics: true, readback: true, mediaInPublish: true,
      maxCommentaryChars: 63206, isMock: false,
      notes: [
        "Publishes as the connected Facebook Page (Page access token).",
        "Images and videos are fetched by Meta from a short-lived signed URL, so the app must run on a public HTTPS address.",
        "Videos are processed by Facebook after upload; the post appears when processing finishes.",
      ],
    };
  }

  formatText(caption: string, hashtags: string[], url: string | null) {
    return facebookText(caption, hashtags, url);
  }

  private pageId(auth: ConnectionAuth) {
    const id = auth.authorUrn.replace("facebook:page:", "");
    if (!/^\d{5,25}$/.test(id)) throw new ProviderError("validation", "Connected Facebook Page ID is invalid; reconnect Facebook");
    return id;
  }
  private url(base: string, path: string, params: Record<string, string> = {}) {
    const q = new URLSearchParams(params).toString();
    return `${base}/${facebookVersion()}/${path}${q ? `?${q}` : ""}`;
  }

  private async classify(res: Response, phase: Phase): Promise<never> {
    const j = (await res.json().catch(() => ({}))) as GraphError;
    const e = j.error ?? {};
    const code = e.code ?? 0;
    const msg = `Facebook ${res.status}${code ? ` (code ${code}${e.error_subcode ? `/${e.error_subcode}` : ""})` : ""}: ${(e.message ?? "").slice(0, 200)}`;
    if (res.status === 401 || code === 190 || code === 102) throw new ProviderError("auth", msg, res.status, undefined, e.fbtrace_id);
    if (code === 506) throw new ProviderError("validation", "Facebook rejected this as a duplicate of a recent post", res.status, undefined, e.fbtrace_id);
    if ([4, 17, 32, 613].includes(code) || res.status === 429) throw new ProviderError("rate_limited", msg, res.status, 3600, e.fbtrace_id);
    if (code === 10 || code === 368 || (code >= 200 && code <= 299) || res.status === 403) throw new ProviderError("permission", msg, res.status, undefined, e.fbtrace_id);
    if (res.status >= 400 && res.status < 500 && !e.is_transient) throw new ProviderError("validation", msg, res.status, undefined, e.fbtrace_id);
    throw new ProviderError(phase === "create" ? "ambiguous" : "not_sent", msg, res.status, undefined, e.fbtrace_id);
  }

  private async call(url: string, token: string, init: RequestInit = {}, phase: Phase = "safe"): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.f(withAppSecretProof(url, token), { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 60_000), redirect: "error" });
    } catch (e) {
      throw new ProviderError(phase === "create" ? "ambiguous" : "not_sent", `Network error talking to Facebook: ${(e as Error).name}`);
    }
    if (!res.ok) await this.classify(res, phase);
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  }

  private post(base: string, path: string, token: string, body: Record<string, string>) {
    return this.call(this.url(base, path), token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) }, "create");
  }

  async uploadMedia(): Promise<never> {
    throw new ProviderError("validation", "Facebook media is attached during publish()");
  }
  async getMediaStatus(): Promise<MediaStatus> {
    return { state: "AVAILABLE" };
  }

  private mediaUrl(f: LocalFile) {
    return publicMediaUrl(f.assetId);
  }
  private assertPublicBase() {
    const base = new URL(env().APP_BASE_URL);
    const testing = env().NODE_ENV !== "production" && Boolean(process.env.FACEBOOK_API_BASE_OVERRIDE);
    if (!testing && (base.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.|0\.0\.0\.0)/.test(base.hostname)))
      throw new ProviderError("validation", "Facebook downloads media from a public HTTPS address. Set APP_BASE_URL to the app's public https:// URL before publishing images or videos to Facebook.");
  }

  /**
   * After an unclear response to a text post, look for the exact message among the Page's latest posts.
   * Found → success with evidence; not found → still ambiguous (Facebook can lag), never a blind resend.
   */
  private async reconcileText(pageId: string, token: string, message: string, since: number): Promise<string | null> {
    try {
      const j = await this.call(this.url(facebookGraphBase(), `${pageId}/feed`, { fields: "id,message,created_time", limit: "10" }), token);
      const hit = ((j.data ?? []) as { id: string; message?: string; created_time?: string }[]).find((p) => p.message === message && p.created_time && Date.parse(p.created_time) >= since - 60_000);
      return hit?.id ?? null;
    } catch {
      return null;
    }
  }

  async publish(input: PublishInput): Promise<PublicationReceipt> {
    const o = (input.platformOptions ?? {}) as FacebookOptions;
    const token = input.auth.accessToken;
    const pageId = this.pageId(input.auth);
    const main = input.files?.main;
    const started = Date.now();
    let created: Record<string, unknown>;
    let postId: string;
    try {
      if (!main) {
        if (!input.commentary.trim()) throw new ProviderError("validation", "A Facebook text post needs text");
        created = await this.post(facebookGraphBase(), `${pageId}/feed`, token, { message: input.commentary });
        postId = String(created.id ?? "");
      } else if (main.kind.includes("video")) {
        this.assertPublicBase();
        created = await this.post(facebookVideoBase(), `${pageId}/videos`, token, { file_url: this.mediaUrl(main), description: input.commentary, ...(o.videoTitle ? { title: o.videoTitle } : {}) });
        postId = String(created.id ?? "");
      } else if (main.kind.includes("image")) {
        this.assertPublicBase();
        created = await this.post(facebookGraphBase(), `${pageId}/photos`, token, { url: this.mediaUrl(main), caption: input.commentary });
        postId = String(created.post_id ?? created.id ?? "");
      } else {
        throw new ProviderError("validation", "Facebook posts take text, one image or one video");
      }
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "ambiguous" && !main) {
        const found = await this.reconcileText(pageId, token, input.commentary, started);
        if (found) return { providerPostId: found, httpStatus: 200, permalink: `https://www.facebook.com/${found}`, readbackVerified: true, warnings: ["The response was lost; the post was found on the Page and recorded."] };
        throw new ProviderError("ambiguous", `${e.message}. The post was not found on the Page yet; check Facebook before resending.`);
      }
      throw e;
    }
    if (!/^[\d_]+$/.test(postId)) throw new ProviderError("ambiguous", "Facebook accepted the request but returned no post ID");
    let permalink: string | undefined;
    let readbackVerified = false;
    try {
      const r = await this.call(this.url(facebookGraphBase(), postId, { fields: "id,permalink_url" }), token);
      if (String(r.id) === postId) {
        readbackVerified = true;
        permalink = typeof r.permalink_url === "string" && /^https:\/\/(www\.)?facebook\.com\//.test(r.permalink_url) ? r.permalink_url : `https://www.facebook.com/${postId}`;
      }
    } catch {
      /* best effort */
    }
    return { providerPostId: postId, httpStatus: 200, permalink: permalink ?? `https://www.facebook.com/${postId}`, readbackVerified,
      warnings: main?.kind.includes("video") ? ["Facebook is processing the video; it appears on the Page when processing finishes."] : [] };
  }

  async checkConnection(auth: ConnectionAuth): Promise<ConnectionCheck> {
    const pageId = this.pageId(auth);
    try {
      const j = await this.call(this.url(facebookGraphBase(), pageId, { fields: "id,name" }), auth.accessToken);
      return String(j.id) === pageId ? { ok: true, subject: pageId, detail: "Page token accepted by Facebook" } : { ok: false, subject: String(j.id), detail: "Token belongs to a different Page" };
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "auth") return { ok: false, detail: "Facebook rejected the Page token (revoked, password changed or access removed)" };
      throw e;
    }
  }

  /** Reactions, comments and shares from the post object; unique viewers from Page Insights (post_total_media_view_unique). */
  async fetchPostMetrics(auth: ConnectionAuth, postId: string): Promise<PostMetrics> {
    const token = auth.accessToken;
    const out: PostMetrics = { impressions: null, membersReached: null, reactions: null, comments: null, reshares: null, clicks: null };
    const j = await this.call(this.url(facebookGraphBase(), postId, { fields: "reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares" }), token);
    const total = (x: unknown) => { const v = (x as { summary?: { total_count?: number } } | undefined)?.summary?.total_count; return typeof v === "number" ? v : null; };
    out.reactions = total(j.reactions);
    out.comments = total(j.comments);
    const shares = (j.shares as { count?: number } | undefined)?.count;
    out.reshares = typeof shares === "number" ? shares : j.shares === undefined && out.reactions !== null ? 0 : null;
    try {
      const ins = await this.call(this.url(facebookGraphBase(), `${postId}/insights`, { metric: "post_total_media_view_unique" }), token);
      const v = ((ins.data ?? []) as { name: string; values?: { value?: number }[] }[]).find((d) => d.name === "post_total_media_view_unique")?.values?.[0]?.value;
      if (typeof v === "number") out.membersReached = v;
    } catch (e) {
      if (!(e instanceof ProviderError && (e.kind === "validation" || e.kind === "permission"))) throw e;
    }
    return out;
  }
}
