export const BOT_KEYS = ["performance", "trends", "competitor", "conversion", "advertising", "github", "opportunity", "feedback", "strategy", "guardian"] as const;
export type BotKey = (typeof BOT_KEYS)[number];

export type Availability = { status: "ready" | "needs_connection" | "permission_restricted" | "unavailable"; detail: string };

export type Finding = {
  kind: string;
  severity: "info" | "opportunity" | "warning" | "danger";
  title: string;
  detail?: string;
  data?: Record<string, unknown>;
  /** Stable key: the same situation updates one finding instead of creating duplicates. */
  dedupeKey: string;
};

export type BotContext = {
  workspaceId: string;
  tz: string;
  now: Date;
  config: Record<string, unknown>;
  state: Record<string, unknown>;
  /** Records API units this run used (shown in run logs; per-platform quota is enforced separately). */
  useUnits(n: number): void;
};

export type BotResult = { summary: string; findings: Finding[]; state?: Record<string, unknown>; skipped?: boolean };

export type BotDefinition = {
  key: BotKey;
  name: string;
  purpose: string;
  defaultIntervalMinutes: number;
  defaultDailyRunLimit: number;
  availability(workspaceId: string): Promise<Availability>;
  run(ctx: BotContext): Promise<BotResult>;
};
