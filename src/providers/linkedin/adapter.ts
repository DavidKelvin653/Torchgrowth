import fs from "node:fs";
import { ProviderError, type ConnectionAuth, type ConnectionCheck, type PostMetrics, type MediaReceipt, type MediaStatus, type MediaStatusInput, type ProviderCapabilities, type PublicationReceipt, type PublishInput, type PublishingProvider, type UploadMediaInput } from "../types";
import { LINKEDIN_COMMENTARY_LIMIT } from "./text";

export type LinkedInAdapterOptions = {
  apiVersion: string; // YYYYMM
  baseUrl?: string; // overridable only for tests against a local simulated API
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

const NOT_SENT_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ECONNRESET_BEFORE_SEND", "CERT_HAS_EXPIRED"]);

/**
 * LinkedIn REST (versioned) adapter: /rest/posts, /rest/images, /rest/videos.
 * Endpoint shapes follow the LinkedIn Posts/Images/Videos API documentation as understood at
 * implementation time; they could not be re-fetched from this build environment, so they are
 * flagged for verification in docs/linkedin-integration.md before the first live post.
 */
export class LinkedInRestAdapter implements PublishingProvider {
  private base: string;
  private userinfoBase: string;
  private fetch: typeof fetch;
  constructor(private opts: LinkedInAdapterOptions) {
    this.base = (opts.baseUrl ?? "https://api.linkedin.com").replace(/\/$/, "");
    this.userinfoBase = this.base;
    this.fetch = opts.fetchImpl ?? fetch;
  }

  getCapabilities(): ProviderCapabilities {
    return {
      provider: "linkedin",
      text: true,
      image: true,
      video: true,
      maxCommentaryChars: LINKEDIN_COMMENTARY_LIMIT,
      readback: false,
      documents: true,
      analytics: true, // only used when the connection was granted r_member_postAnalytics
      isMock: false,
      notes: [
        "Personal-profile posting requires the w_member_social scope.",
        "Read-back/analytics require additional LinkedIn permissions and are not assumed.",
        `API version pinned to ${this.opts.apiVersion}.`,
      ],
    };
  }

  private headers(token: string, extra: Record<string, string> = {}) {
    return {
      Authorization: `Bearer ${token}`,
      "LinkedIn-Version": this.opts.apiVersion,
      "X-Restli-Protocol-Version": "2.0.0",
      ...extra,
    };
  }

  private async call(url: string, init: RequestInit, phase: "safe" | "create"): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetch(url, { ...init, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30000), redirect: "error" });
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string; errors?: { code?: string }[] } }).cause;
      const codes = [cause?.code, ...(cause?.errors ?? []).map((x) => x.code)].filter(Boolean) as string[];
      // All connection attempts failed before any byte was sent, or fetch refused locally (e.g. blocked port).
      if ((codes.length && codes.every((c) => NOT_SENT_CODES.has(c))) || cause?.message === "bad port")
        throw new ProviderError("not_sent", `Could not reach LinkedIn (${codes.join(",") || cause?.message}); request was not sent`);
      // Timeout or connection drop after the request may have been transmitted.
      throw new ProviderError(phase === "create" ? "ambiguous" : "server", `Network error talking to LinkedIn: ${(e as Error).name}`);
    }
    if (res.ok) return res;
    const correlationId = res.headers.get("x-li-uuid") ?? res.headers.get("x-restli-id") ?? undefined;
    let detail = "";
    try {
      const j = (await res.json()) as { message?: string; serviceErrorCode?: number };
      detail = (j.message ?? "").slice(0, 300);
    } catch {
      /* ignore */
    }
    const s = res.status;
    if (s === 401) throw new ProviderError("auth", `LinkedIn rejected the access token (401). Reconnect the account. ${detail}`, s, undefined, correlationId);
    if (s === 403) throw new ProviderError("permission", `LinkedIn denied this operation (403): missing permission or product access. ${detail}`, s, undefined, correlationId);
    if (s === 429) {
      const ra = Number(res.headers.get("retry-after") ?? "");
      throw new ProviderError("rate_limited", "LinkedIn rate limit reached (429)", s, Number.isFinite(ra) && ra > 0 ? ra : undefined, correlationId);
    }
    if (s >= 400 && s < 500) throw new ProviderError("validation", `LinkedIn rejected the request (${s}). ${detail}`, s, undefined, correlationId);
    throw new ProviderError(phase === "create" ? "ambiguous" : "server", `LinkedIn server error (${s}). ${detail}`, s, undefined, correlationId);
  }

  async uploadMedia(input: UploadMediaInput): Promise<MediaReceipt> {
    if (input.kind === "video") return this.uploadVideo(input);
    return this.uploadSingle(input, input.kind === "document" ? "documents" : "images");
  }

  /** Images and documents share the single-PUT initializeUpload flow. */
  private async uploadSingle(input: UploadMediaInput, collection: "images" | "documents"): Promise<MediaReceipt> {
    const res = await this.call(
      `${this.base}/rest/${collection}?action=initializeUpload`,
      {
        method: "POST",
        headers: this.headers(input.auth.accessToken, { "Content-Type": "application/json" }),
        body: JSON.stringify({ initializeUploadRequest: { owner: input.auth.authorUrn } }),
      },
      "safe",
    );
    const j = (await res.json()) as { value?: { uploadUrl?: string; image?: string; document?: string } };
    const uploadUrl = j.value?.uploadUrl;
    const image = collection === "images" ? j.value?.image : j.value?.document;
    if (!uploadUrl || !image) throw new ProviderError("server", `LinkedIn ${collection} initializeUpload response missing uploadUrl/URN`);
    assertLinkedInUploadUrl(uploadUrl, this.base);
    const data = await fs.promises.readFile(input.filePath);
    await this.call(uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${input.auth.accessToken}`, "Content-Type": input.mime }, body: data }, "safe");
    return { mediaUrn: image };
  }

  private async uploadVideo(input: UploadMediaInput): Promise<MediaReceipt> {
    const res = await this.call(
      `${this.base}/rest/videos?action=initializeUpload`,
      {
        method: "POST",
        headers: this.headers(input.auth.accessToken, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          initializeUploadRequest: { owner: input.auth.authorUrn, fileSizeBytes: input.byteSize, uploadCaptions: false, uploadThumbnail: false },
        }),
      },
      "safe",
    );
    const j = (await res.json()) as {
      value?: { video?: string; uploadToken?: string; uploadInstructions?: { uploadUrl: string; firstByte: number; lastByte: number }[] };
    };
    const video = j.value?.video;
    const instructions = j.value?.uploadInstructions ?? [];
    if (!video || instructions.length === 0) throw new ProviderError("server", "LinkedIn video initializeUpload response missing video/uploadInstructions");
    const fh = await fs.promises.open(input.filePath, "r");
    const etags: string[] = [];
    try {
      for (const part of instructions) {
        assertLinkedInUploadUrl(part.uploadUrl, this.base);
        const len = part.lastByte - part.firstByte + 1;
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, part.firstByte);
        const r = await this.call(part.uploadUrl, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: buf }, "safe");
        const etag = r.headers.get("etag");
        if (!etag) throw new ProviderError("server", "LinkedIn video part upload returned no ETag");
        etags.push(etag);
      }
    } finally {
      await fh.close();
    }
    await this.call(
      `${this.base}/rest/videos?action=finalizeUpload`,
      {
        method: "POST",
        headers: this.headers(input.auth.accessToken, { "Content-Type": "application/json" }),
        body: JSON.stringify({ finalizeUploadRequest: { video, uploadToken: j.value?.uploadToken ?? "", uploadedPartIds: etags } }),
      },
      "safe",
    );
    return { mediaUrn: video };
  }

  async getMediaStatus(input: MediaStatusInput): Promise<MediaStatus> {
    const path = input.kind === "image" ? "images" : input.kind === "document" ? "documents" : "videos";
    const res = await this.call(`${this.base}/rest/${path}/${encodeURIComponent(input.mediaUrn)}`, { method: "GET", headers: this.headers(input.auth.accessToken) }, "safe");
    const j = (await res.json()) as { status?: string; processingFailureReason?: string };
    if (j.status === "AVAILABLE") return { state: "AVAILABLE" };
    if (j.status === "PROCESSING_FAILED") return { state: "FAILED", detail: j.processingFailureReason ?? "Processing failed" };
    return { state: "PROCESSING", detail: j.status };
  }

  /** GET /v2/userinfo with the member token: 200 = token valid; 401 = revoked/expired. */
  async checkConnection(auth: ConnectionAuth): Promise<ConnectionCheck> {
    try {
      const res = await this.call(`${this.userinfoBase}/v2/userinfo`, { method: "GET", headers: { Authorization: `Bearer ${auth.accessToken}` } }, "safe");
      const j = (await res.json()) as { sub?: string };
      const expected = auth.authorUrn.replace("urn:li:person:", "");
      if (j.sub && j.sub !== expected) return { ok: false, subject: j.sub, detail: "Token now belongs to a different LinkedIn member" };
      return { ok: true, subject: j.sub, detail: "Token accepted by LinkedIn" };
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "auth") return { ok: false, detail: "LinkedIn rejected the token (revoked or expired)" };
      throw e;
    }
  }

  /**
   * Member post analytics (memberCreatorPostAnalytics, requires r_member_postAnalytics).
   * Endpoint shape is UNVERIFIED against live LinkedIn (see docs/linkedin-integration.md); missing
   * metrics stay null.
   */
  async fetchPostMetrics(auth: ConnectionAuth, providerPostId: string): Promise<PostMetrics> {
    const kind = providerPostId.startsWith("urn:li:ugcPost:") ? "ugcPost" : "share";
    const entity = `(${kind}:${encodeURIComponent(providerPostId)})`;
    const types = { impressions: "IMPRESSION", membersReached: "MEMBERS_REACHED", reactions: "REACTION", comments: "COMMENT", reshares: "RESHARE" } as const;
    const out: PostMetrics = { impressions: null, membersReached: null, reactions: null, comments: null, reshares: null, clicks: null };
    for (const [key, qt] of Object.entries(types) as [keyof typeof types, string][]) {
      const res = await this.call(`${this.base}/rest/memberCreatorPostAnalytics?q=entity&entity=${entity}&queryType=${qt}&aggregation=TOTAL`, { method: "GET", headers: this.headers(auth.accessToken) }, "safe");
      const j = (await res.json()) as { elements?: { count?: number }[] };
      if (Array.isArray(j.elements) && j.elements.length) out[key] = j.elements.reduce((s, e) => s + (Number.isFinite(e.count) ? Number(e.count) : 0), 0);
    }
    return out;
  }

  async publish(input: PublishInput): Promise<PublicationReceipt> {
    if (input.commentary.length > LINKEDIN_COMMENTARY_LIMIT) throw new ProviderError("validation", `Post text exceeds ${LINKEDIN_COMMENTARY_LIMIT} characters`);
    const body = buildPostBody({ authorUrn: input.auth.authorUrn, commentary: input.commentary, media: input.media });
    const res = await this.call(
      `${this.base}/rest/posts`,
      { method: "POST", headers: this.headers(input.auth.accessToken, { "Content-Type": "application/json" }), body: JSON.stringify(body) },
      "create",
    );
    const id = res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id");
    if (!id) {
      // The provider accepted (2xx) but we cannot identify the post: needs reconciliation, never a resend.
      throw new ProviderError("ambiguous", `LinkedIn returned ${res.status} without a post ID header`, res.status);
    }
    return {
      providerPostId: id,
      httpStatus: res.status,
      correlationId: res.headers.get("x-li-uuid") ?? undefined,
      permalink: derivePermalink(id),
    };
  }
}

/** Upload URLs come from LinkedIn responses; refuse to send tokens/bytes anywhere unexpected (SSRF guard). */
export function assertLinkedInUploadUrl(url: string, base: string) {
  const u = new URL(url);
  const baseHost = new URL(base).host;
  const ok = u.protocol === "https:" ? /(^|\.)linkedin\.com$|(^|\.)licdn\.com$/.test(u.hostname) : u.host === baseHost;
  if (!ok) throw new ProviderError("server", `Refusing upload to unexpected host ${u.hostname}`);
}

/**
 * Derived permalink. The /feed/update/<urn> form is widely used but should be confirmed by opening it;
 * the UI labels it as derived until the owner verifies.
 */
export function derivePermalink(urn: string): string | undefined {
  if (!/^urn:li:(share|ugcPost|activity):[A-Za-z0-9_-]+$/.test(urn)) return undefined;
  return `https://www.linkedin.com/feed/update/${urn}/`;
}


/**
 * The exact JSON body sent to POST /rest/posts. Shared by the real send and the owner-facing
 * "what will be sent" preview, so the preview cannot drift from what is actually transmitted.
 */
export function buildPostBody(i: { authorUrn: string; commentary: string; media?: { mediaUrn: string; altText?: string; title?: string } }): Record<string, unknown> {
  const body: Record<string, unknown> = {
    author: i.authorUrn,
    commentary: i.commentary,
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };
  if (i.media) {
    body.content = {
      media: { id: i.media.mediaUrn, ...(i.media.altText ? { altText: i.media.altText.slice(0, 4000) } : {}), ...(i.media.title ? { title: i.media.title } : {}) },
    };
  }
  return body;
}

/** LinkedIn retires API versions roughly 12 months after release. Validates format and age. */
export function apiVersionStatus(version: string | undefined, now = new Date()): { ok: boolean; level: "ok" | "warn" | "bad"; message: string } {
  if (!version) return { ok: false, level: "bad", message: "LINKEDIN_API_VERSION is not set" };
  const m = /^(\d{4})(\d{2})$/.exec(version);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return { ok: false, level: "bad", message: `"${version}" is not a valid YYYYMM version` };
  const months = (now.getUTCFullYear() - Number(m[1])) * 12 + (now.getUTCMonth() + 1 - Number(m[2]));
  if (months < 0) return { ok: false, level: "bad", message: `${version} is in the future; LinkedIn will reject it` };
  if (months >= 12) return { ok: false, level: "bad", message: `${version} is ${months} months old and has probably been retired. Pick a version from the last few months.` };
  if (months >= 9) return { ok: true, level: "warn", message: `${version} is ${months} months old. Plan to move to a newer version soon.` };
  return { ok: true, level: "ok", message: `${version} (${months} month${months === 1 ? "" : "s"} old)` };
}
