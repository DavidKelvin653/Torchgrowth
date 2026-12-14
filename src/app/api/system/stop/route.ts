import { z } from "zod";
import { authed, body } from "@/lib/api";
import { q } from "@/lib/db";
import { audit } from "@/lib/audit";

// Emergency global stop: blocks every future send at the pre-send gate. In-flight network requests cannot be recalled.
export const POST = authed(async ({ req, user }) => {
  const b = await body(req, z.object({ stopped: z.boolean() }));
  await q(`UPDATE system_settings SET value=$1, updated_at=now() WHERE key='global_stop'`, [JSON.stringify({ stopped: b.stopped, by: user.id, at: new Date().toISOString() })]);
  const inflight = await q<{ n: number }>(`SELECT count(*)::int n FROM posts WHERE status='SENDING'`);
  await audit({ actor: `user:${user.id}`, action: b.stopped ? "system.global_stop" : "system.global_resume" });
  return { ok: true, inFlight: inflight[0]?.n ?? 0 };
});
