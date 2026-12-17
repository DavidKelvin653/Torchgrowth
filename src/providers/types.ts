export type ProviderCapabilities = {
  provider: string;
  text: boolean;
  image: boolean;
  video: boolean;
  maxCommentaryChars: number;
  readback: boolean;
  /** PDF document ("carousel") posts. */
  documents: boolean;
  /** Post performance metrics retrieval (requires the platform's analytics permission). */
  analytics: boolean;
  /** The upload is part of the publish call (YouTube videos.insert, Instagram container + publish): no separate media phase. */
  mediaInPublish?: boolean;
  isMock: boolean;
  notes: string[];
};

export type ConnectionAuth = { accessToken: string; authorUrn: string; connectionId: string };

export type UploadMediaInput = {
  auth: ConnectionAuth;
  kind: MediaKind;
  filePath: string;
  byteSize: number;
  mime: string;
};
export type MediaReceipt = { mediaUrn: string };
export type MediaKind = "image" | "video" | "document";
export type MediaStatusInput = { auth: ConnectionAuth; kind: MediaKind; mediaUrn: string };
export type MediaStatus = { state: "PROCESSING" | "AVAILABLE" | "FAILED"; detail?: string };

export type PublishInput = {
  auth: ConnectionAuth;
  revisionId: string;
  attemptId: string;
  commentary: string; // final text, not yet provider-escaped
  media?: { kind: MediaKind; mediaUrn: string; altText?: string; title?: string };
  /** Approved platform-specific content (YouTube title/description/tags/privacy, Instagram media type...). */
  platformOptions?: Record<string, unknown>;
  /** Local files for providers with mediaInPublish. */
  files?: { main?: LocalFile; thumbnail?: LocalFile; items?: LocalFile[] };
};
export type LocalFile = { assetId: string; path: string; mime: string; byteSize: number; kind: string; width: number | null; height: number | null; durationMs: number | null };
export type PublicationReceipt = { providerPostId: string; httpStatus: number; correlationId?: string; permalink?: string;
  /** True only when the post was read back from the platform after creation (e.g. permalink fetched). */
  readbackVerified?: boolean; warnings?: string[] };

/**
 * Outcome classes drive retry policy. "ambiguous" means the provider may have created the post;
 * the caller must never blindly retry it.
 */
export type ProviderErrorKind = "validation" | "auth" | "permission" | "rate_limited" | "not_sent" | "ambiguous" | "server";

export class ProviderError extends Error {
  constructor(
    public readonly kind: ProviderErrorKind,
    message: string,
    public readonly httpStatus?: number,
    public readonly retryAfterSec?: number,
    public readonly correlationId?: string,
  ) {
    super(message);
  }
}

/** Real metrics as reported by the platform. Fields the platform does not report are null, never guessed. */
export type PostMetrics = { impressions: number | null; membersReached: number | null; reactions: number | null; comments: number | null; reshares: number | null; clicks: number | null };
export type ConnectionCheck = { ok: boolean; subject?: string; detail: string };

export interface PublishingProvider {
  getCapabilities(): ProviderCapabilities;
  /** Platform text format (default: LinkedIn little-text). */
  formatText?(caption: string, hashtags: string[], destinationUrl: string | null, platformOptions: Record<string, unknown>): string;
  /** Lightweight authenticated identity call; detects revoked/expired tokens before a scheduled send. */
  checkConnection?(auth: ConnectionAuth): Promise<ConnectionCheck>;
  fetchPostMetrics?(auth: ConnectionAuth, providerPostId: string): Promise<PostMetrics>;
  uploadMedia(input: UploadMediaInput): Promise<MediaReceipt>;
  getMediaStatus(input: MediaStatusInput): Promise<MediaStatus>;
  publish(input: PublishInput): Promise<PublicationReceipt>;
}
