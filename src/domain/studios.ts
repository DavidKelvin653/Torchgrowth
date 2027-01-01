import { cookies } from "next/headers";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { isStudio, type StudioId } from "@/lib/studios";

const COOKIE = "tg_studio";
export const studiosOn = async () => Boolean((await q1<{ on: boolean | null }>(`SELECT (value->>'on')::boolean "on" FROM system_settings WHERE key='studios'`))?.on);
export const switchStudios = (on: boolean) => q(`INSERT INTO system_settings(key, value) VALUES ('studios', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify({ on })]);
/** The choice lives until the browser closes or the person signs out, unless they asked to open it next time. */
export async function currentStudio(userId: string): Promise<{ on: boolean; studio: StudioId | null }> {
  if (!(await studiosOn())) return { on: false, studio: null };
  const now = (await cookies()).get(COOKIE)?.value; if (isStudio(now)) return { on: true, studio: now };
  return { on: true, studio: (await q1<{ studio: StudioId | null }>(`SELECT studio FROM user_prefs WHERE user_id=$1`, [userId]))?.studio ?? null };
}
export async function keepStudio(studio: StudioId) { (await cookies()).set(COOKIE, studio, { path: "/", sameSite: "lax", httpOnly: true, secure: env().APP_BASE_URL.startsWith("https://") }); }
export const STUDIO_COOKIE = COOKIE;
