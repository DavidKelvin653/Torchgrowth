import { DateTime } from "luxon";
import { q1, type Queryable, pool } from "./db";
import { AppError } from "./errors";

/**
 * Atomic per-connection daily quota accounting. Refuses (without consuming) when the request would
 * exceed the limit, so the platform's own quota is never overrun. Day boundary follows the platform
 * (YouTube resets at midnight Pacific Time).
 */
export async function consumeQuota(provider: string, connectionId: string, units: number, dailyLimit: number, tz = "America/Los_Angeles", c: Queryable = pool()) {
  const day = DateTime.now().setZone(tz).toISODate()!;
  const r = await q1<{ units: number }>(
    `INSERT INTO api_quota_usage(provider, connection_id, day, units) SELECT $1::text, $2::uuid, $3::date, $4::int WHERE $4::int <= $5::int
     ON CONFLICT (provider, connection_id, day) DO UPDATE SET units = api_quota_usage.units + EXCLUDED.units
       WHERE api_quota_usage.units + EXCLUDED.units <= $5::int
     RETURNING units`,
    [provider, connectionId, day, units, dailyLimit],
    c,
  );
  if (!r) throw new AppError("QUOTA_EXHAUSTED", `${provider} daily API quota would be exceeded (${dailyLimit} units/day). Work resumes after the daily reset.`, 429);
  return r.units;
}

export async function quotaUsed(provider: string, connectionId: string, tz = "America/Los_Angeles") {
  const day = DateTime.now().setZone(tz).toISODate()!;
  const r = await q1<{ units: number }>(`SELECT units FROM api_quota_usage WHERE provider=$1 AND connection_id=$2 AND day=$3`, [provider, connectionId, day]);
  return r?.units ?? 0;
}
