export type ProviderCapabilities = {
  provider: string;
  text: boolean;
  image: boolean;
  video: boolean;
  maxCommentaryChars: number;
  readback: boolean;
  isMock: boolean;
  notes: string[];
};

export type ConnectionAuth = { accessToken: string; authorUrn: string; connectionId: string };

export type UploadMediaInput = {
  auth: ConnectionAuth;
  kind: "image" | "video";
  filePath: string;
  byteSize: number;
  mime: string;
};
export type MediaReceipt = { mediaUrn: string };
export type MediaStatusInput = { auth: ConnectionAuth; kind: "image" | "video"; mediaUrn: string };
export type MediaStatus = { state: "PROCESSING" | "AVAILABLE" | "FAILED"; detail?: string };

export type PublishInput = {
  auth: ConnectionAuth;
  revisionId: string;
  attemptId: string;
  commentary: string; // final text, not yet provider-escaped
  media?: { kind: "image" | "video"; mediaUrn: string; altText?: string; title?: string };
};
export type PublicationReceipt = { providerPostId: string; httpStatus: number; correlationId?: string; permalink?: string };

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

export interface PublishingProvider {
  getCapabilities(): ProviderCapabilities;
  uploadMedia(input: UploadMediaInput): Promise<MediaReceipt>;
  getMediaStatus(input: MediaStatusInput): Promise<MediaStatus>;
  publish(input: PublishInput): Promise<PublicationReceipt>;
}
