import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  // Key ring: TOKEN_ENCRYPTION_KEY is the active key (base64, 32 bytes) at TOKEN_KEY_VERSION.
  // Older keys may be supplied as TOKEN_ENCRYPTION_KEY_V<n> for decryption during rotation.
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  TOKEN_KEY_VERSION: z.coerce.number().int().positive().default(1),
  LINKEDIN_CLIENT_ID: z.string().default(""),
  LINKEDIN_CLIENT_SECRET: z.string().default(""),
  LINKEDIN_REDIRECT_URI: z.string().default(""),
  LINKEDIN_API_MODE: z.enum(["rest"]).default("rest"),
  LINKEDIN_API_VERSION: z.string().regex(/^\d{6}$/, "LINKEDIN_API_VERSION must be YYYYMM").optional().or(z.literal("")),
  LINKEDIN_SCOPES: z.string().default("openid profile w_member_social"),
  YOUTUBE_CLIENT_ID: z.string().default(""),
  YOUTUBE_CLIENT_SECRET: z.string().default(""),
  YOUTUBE_REDIRECT_URI: z.string().default(""),
  // YouTube Data API daily quota for the owner's Google Cloud project (default allocation 10,000 units).
  YOUTUBE_DAILY_QUOTA: z.coerce.number().int().positive().default(10000),
  // Google Ads (read-only reporting). Uses the same Google OAuth client as YouTube plus your developer token.
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().default(""),
  GOOGLE_ADS_REDIRECT_URI: z.string().default(""),
  GOOGLE_ADS_LOGIN_CUSTOMER_ID: z.string().regex(/^\d{10}$/).optional().or(z.literal("")),
  FACEBOOK_APP_ID: z.string().default(""),
  FACEBOOK_APP_SECRET: z.string().default(""),
  FACEBOOK_REDIRECT_URI: z.string().default(""),
  // Meta advertising accounts: the same Meta app, with a login configuration of their own that asks for ads permissions.
  META_ADS_CONFIG_ID: z.string().default(""),
  META_ADS_REDIRECT_URI: z.string().default(""),
  /** Other hostnames that may show Torch itself, comma separated, for example while moving to a new address. */
  APP_EXTRA_HOSTS: z.string().default(""),
  /** Where custom domains point (CNAME), when the host uses one fixed address. Leave empty if the host shows an address per domain, as Railway does. */
  CUSTOM_DOMAIN_TARGET: z.string().regex(/^[a-z0-9.-]+$/).optional().or(z.literal("")).default(""),
  /** Facebook Login for Business configuration ID (Meta Unified Login for Facebook Pages + Instagram). Not a secret, but server-side only. */
  FACEBOOK_CONFIG_ID: z.string().regex(/^\d{5,25}$/, "FACEBOOK_CONFIG_ID must be the numeric configuration ID").optional().or(z.literal("")).default(""),
  // Messaging (email/WhatsApp): live sending stays off unless this is explicitly enabled AND the owner authorizes each channel.
  MESSAGING_LIVE_ENABLED: z.string().optional().transform((v) => v === "1" || v === "true"),
  // Tests only: send live-provider requests to a fake server instead of api.resend.com / api.postmarkapp.com / graph.facebook.com.
  MESSAGING_API_BASE_OVERRIDE: z.string().url().optional().or(z.literal("")),
  // Tests only: a simulated Paystack server. Refused in production.
  PAYSTACK_API_BASE_OVERRIDE: z.string().url().optional().or(z.literal("")),
  // Agent Connect: allow http://localhost external agents (local development/tests only; refused in production).
  AGENT_CONNECT_ALLOW_LOCAL: z.string().optional().transform((v) => v === "1" || v === "true"),
  // Android app (Trusted Web Activity) verification: package name and signing-certificate SHA-256 fingerprints (comma-separated).
  ANDROID_TWA_PACKAGE: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, "ANDROID_TWA_PACKAGE must look like com.example.app").optional().or(z.literal("")),
  ANDROID_TWA_CERT_SHA256: z.string().regex(/^([0-9A-F]{2}(:[0-9A-F]{2}){31})(,[0-9A-F]{2}(:[0-9A-F]{2}){31})*$/, "ANDROID_TWA_CERT_SHA256 must be colon-separated upper-case SHA-256 fingerprints").optional().or(z.literal("")),
  FACEBOOK_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/, "FACEBOOK_GRAPH_VERSION must look like v27.0").optional().or(z.literal("")),
  TIKTOK_CLIENT_KEY: z.string().default(""),
  TIKTOK_CLIENT_SECRET: z.string().default(""),
  TIKTOK_REDIRECT_URI: z.string().default(""),
  INSTAGRAM_APP_ID: z.string().default(""),
  INSTAGRAM_APP_SECRET: z.string().default(""),
  INSTAGRAM_REDIRECT_URI: z.string().default(""),
  INSTAGRAM_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/, "INSTAGRAM_GRAPH_VERSION must look like v24.0").optional().or(z.literal("")),
  // Optional: shared secret for signed conversion webhooks (e.g. from your shop). Empty = webhook disabled.
  CONVERSION_WEBHOOK_SECRET: z.string().default(""),
  // Optional GitHub token for the Torch GitHub bot (raises GitHub's 60 requests/hour unauthenticated limit).
  GITHUB_TOKEN: z.string().default(""),
  ASSET_ROOT: z.string().default("./data/assets"),
  APP_DEFAULT_TIMEZONE: z.string().default("Africa/Lagos"),
  AI_PROVIDER: z.enum(["none", "openai-compatible"]).default("none"),
  AI_BASE_URL: z.string().default(""),
  AI_MODEL: z.string().default(""),
  AI_API_KEY: z.string().default(""),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().max(4000).default(700),
  ALLOW_LIVE_PUBLISH: bool,
  /** Second lock on automatic plan payments. Without it no saved card is ever charged, whatever the settings say. */
  ALLOW_LIVE_CHARGES: bool,
  /** Second lock on advertising money. Without it no real ad is ever started or given more money, whoever approves it. Pausing always works. */
  ALLOW_LIVE_ADS: bool,
  ALLOW_MOCK_PROVIDER: bool,
  MAX_IMAGE_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  MAX_VIDEO_BYTES: z.coerce.number().int().positive().default(100 * 1024 * 1024),
  // Website hosting per brand, unless the installation owner sets other limits for it.
  HOSTING_MAX_SITES: z.coerce.number().int().min(0).default(5),
  HOSTING_STORAGE_MB: z.coerce.number().int().min(0).default(2048),
  HOSTING_BANDWIDTH_MB: z.coerce.number().int().min(0).default(10240),
  SCHEDULE_GRACE_MINUTES: z.coerce.number().int().positive().default(60),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().max(8).default(2),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Validates configuration. In production, insecure configurations are rejected. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === "production") {
    const problems: string[] = [];
    if (!e.APP_BASE_URL.startsWith("https://")) problems.push("APP_BASE_URL must use https in production");
    if (e.ALLOW_MOCK_PROVIDER) problems.push("ALLOW_MOCK_PROVIDER must be false in production");
    if (e.PAYSTACK_API_BASE_OVERRIDE) problems.push("PAYSTACK_API_BASE_OVERRIDE must be empty in production");
    if (e.AGENT_CONNECT_ALLOW_LOCAL) problems.push("AGENT_CONNECT_ALLOW_LOCAL must be off in production");
    if (e.SESSION_SECRET.includes("generate") || e.SESSION_SECRET.length < 48)
      problems.push("SESSION_SECRET must be a random value of at least 48 characters in production");
    for (const k of ["LINKEDIN_REDIRECT_URI", "YOUTUBE_REDIRECT_URI", "INSTAGRAM_REDIRECT_URI", "FACEBOOK_REDIRECT_URI", "TIKTOK_REDIRECT_URI", "GOOGLE_ADS_REDIRECT_URI", "META_ADS_REDIRECT_URI"] as const)
      if (e[k] && !e[k].startsWith("https://")) problems.push(`${k} must use https in production`);
    if (problems.length) throw new Error(`Refusing insecure production configuration: ${problems.join("; ")}`);
  }
  cached = e;
  return e;
}

export function resetEnvCache() {
  cached = null;
}

export function linkedinConfigured(): boolean {
  const e = env();
  return Boolean(e.LINKEDIN_CLIENT_ID && e.LINKEDIN_CLIENT_SECRET && e.LINKEDIN_REDIRECT_URI && e.LINKEDIN_API_VERSION);
}

export function mockProviderAllowed(): boolean {
  const e = env();
  return e.NODE_ENV !== "production" && e.ALLOW_MOCK_PROVIDER;
}
