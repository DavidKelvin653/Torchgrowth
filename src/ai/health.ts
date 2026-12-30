import { q } from "@/lib/db";

/** Rest after 1, 2, 3 … failures in a row: half a minute, one, two … at most ten minutes. A limit for the day rests an hour. */
export const restSeconds = (fails: number, forTheDay = false) => (forTheDay ? 3600 : Math.min(600, 30 * 2 ** Math.max(0, fails - 1)));
export async function modelBusy(providerId: string, model: string, reason: string, forTheDay = false) {
  const r = await q<{ fails: number }>(`INSERT INTO ai_model_health(provider_id, model, rest_until, reason) VALUES ($1,$2,now() + make_interval(secs => $4),$3)
    ON CONFLICT (provider_id, model) DO UPDATE SET fails=CASE WHEN ai_model_health.updated_at > now() - interval '1 hour' THEN ai_model_health.fails+1 ELSE 1 END, reason=$3, updated_at=now() RETURNING fails`, [providerId, model, reason.slice(0, 200), restSeconds(1, forTheDay)]);
  if (!forTheDay) await q(`UPDATE ai_model_health SET rest_until=now() + make_interval(secs => $3) WHERE provider_id=$1 AND model=$2`, [providerId, model, restSeconds(r[0]!.fails)]);
}
export const modelWorks = (providerId: string, model: string) => q(`DELETE FROM ai_model_health WHERE provider_id=$1 AND model=$2`, [providerId, model]);
/** Models that rest now, as `providerId:model`. */
export const restingModels = async (providerIds: string[]) => new Set((await q<{ ref: string }>(`SELECT provider_id || ':' || model ref FROM ai_model_health WHERE provider_id=ANY($1::uuid[]) AND rest_until > now()`, [providerIds])).map((r) => r.ref));
