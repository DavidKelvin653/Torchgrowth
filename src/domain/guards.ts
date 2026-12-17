import { q1, type Queryable, pool } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

/** Real (non-mock) sends require the deployment-level ALLOW_LIVE_PUBLISH switch in addition to per-post/campaign authorization. */
export async function assertLiveAllowed(connectionId: string, c: Queryable = pool()) {
  const conn = await q1<{ provider: string }>(`SELECT provider FROM social_connections WHERE id=$1`, [connectionId], c);
  if (conn && conn.provider !== "mock" && !env().ALLOW_LIVE_PUBLISH)
    throw new AppError("LIVE_PUBLISH_DISABLED", "Live publishing is disabled on this server (ALLOW_LIVE_PUBLISH=false). The owner must enable it explicitly.", 409);
}
