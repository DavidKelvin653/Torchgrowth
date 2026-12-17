import { env, mockProviderAllowed } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { LinkedInRestAdapter } from "./linkedin/adapter";
import { MockProvider } from "./mock";
import { FacebookAdapter } from "./facebook/adapter";
import { TikTokAdapter } from "./tiktok/adapter";
import { InstagramAdapter } from "./instagram/adapter";
import { YouTubeAdapter } from "./youtube/adapter";
import type { PublishingProvider } from "./types";

let override: Partial<Record<string, PublishingProvider>> = {};
let mockSingleton: MockProvider | null = null;

/** Test hook: inject providers (e.g. a LinkedIn adapter pointed at a simulated API). */
export function setProviderOverride(name: string, p: PublishingProvider | undefined) {
  override = { ...override, [name]: p };
}

export function getProvider(name: string): PublishingProvider {
  const o = override[name];
  if (o) return o;
  if (name === "mock") {
    if (!mockProviderAllowed()) throw new AppError("MOCK_DISABLED", "Mock provider is disabled in this environment", 403);
    mockSingleton ??= new MockProvider();
    return mockSingleton;
  }
  if (name === "linkedin") {
    const e = env();
    if (!e.LINKEDIN_API_VERSION) throw new AppError("LINKEDIN_NOT_CONFIGURED", "LINKEDIN_API_VERSION is not configured", 503);
    const baseUrl = e.NODE_ENV !== "production" ? process.env.LINKEDIN_API_BASE_OVERRIDE || undefined : undefined;
    return new LinkedInRestAdapter({ apiVersion: e.LINKEDIN_API_VERSION, baseUrl });
  }
  if (name === "instagram") return new InstagramAdapter();
  if (name === "facebook") return new FacebookAdapter();
  if (name === "tiktok") return new TikTokAdapter();
  if (name === "youtube") return new YouTubeAdapter({ dailyQuota: env().YOUTUBE_DAILY_QUOTA });
  throw new AppError("UNKNOWN_PROVIDER", `Unknown provider ${name}`, 500);
}
