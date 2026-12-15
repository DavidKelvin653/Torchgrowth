import { randomUUID } from "node:crypto";
import { ProviderError, type MediaStatus, type ProviderCapabilities, type PublicationReceipt, type PublishInput, type PublishingProvider } from "./types";

export type MockBehavior = {
  publish?: (input: PublishInput) => Promise<PublicationReceipt> | PublicationReceipt;
  mediaStatus?: () => MediaStatus;
};

/**
 * MOCK provider for tests and local demos. It publishes nothing anywhere.
 * Refused in production (see providers/registry.ts and lib/env.ts).
 */
export class MockProvider implements PublishingProvider {
  public calls: { publish: PublishInput[]; uploads: number } = { publish: [], uploads: 0 };
  constructor(public behavior: MockBehavior = {}) {}
  getCapabilities(): ProviderCapabilities {
    return { provider: "mock", text: true, image: true, video: true, maxCommentaryChars: 3000, readback: false, documents: true, analytics: false, isMock: true, notes: ["MOCK: nothing is published."] };
  }
  async uploadMedia() {
    this.calls.uploads++;
    return { mediaUrn: `urn:li:image:MOCK-${randomUUID()}` };
  }
  async getMediaStatus(): Promise<MediaStatus> {
    return this.behavior.mediaStatus?.() ?? { state: "AVAILABLE" };
  }
  async publish(input: PublishInput): Promise<PublicationReceipt> {
    this.calls.publish.push(input);
    if (this.behavior.publish) return this.behavior.publish(input);
    if (input.commentary.length > 3000) throw new ProviderError("validation", "too long");
    return { providerPostId: `urn:li:share:MOCK-${randomUUID()}`, httpStatus: 201 };
  }
}
