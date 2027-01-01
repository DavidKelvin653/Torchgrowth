import { cookies } from "next/headers";
import { z } from "zod";
import { authed, body } from "@/lib/api";
import { env } from "@/lib/env";
import { q1 } from "@/lib/db";
import { keepStudio } from "@/domain/studios";
import { LESSONS } from "@/lib/lessons";
import { ALL_PAGES } from "@/lib/nav-map";

const Input = z.object({ theme: z.enum(["dark", "light", "system"]).optional(), pins: z.array(z.string().refine((h) => ALL_PAGES.some((p) => p.href === h), "Unknown page")).max(8).optional(), tourDone: z.boolean().optional(), lessonDone: z.string().refine((l) => LESSONS.some((x) => x.id === l), "Unknown lesson").optional(), studio: z.enum(["growth", "business"]).optional(), studioNext: z.boolean().optional() }).strict();

export const POST = authed(async ({ req, user }) => {
  const b = await body(req, Input);
  const r = await q1<{ theme: string; pins: string[] }>(
    `INSERT INTO user_prefs(user_id, theme, pins, tour_done, lessons) VALUES ($1, COALESCE($2,'dark'), COALESCE($3::text[],'{}'), COALESCE($4,false), array_remove(ARRAY[$5::text], NULL))
     ON CONFLICT (user_id) DO UPDATE SET theme=COALESCE($2, user_prefs.theme), pins=COALESCE($3::text[], user_prefs.pins), tour_done=COALESCE($4, user_prefs.tour_done), lessons=(SELECT COALESCE(array_agg(DISTINCT l), '{}') FROM unnest(user_prefs.lessons || EXCLUDED.lessons) l), updated_at=now() RETURNING theme, pins`, [user.id, b.theme ?? null, b.pins ? [...new Set(b.pins)] : null, b.tourDone ?? null, b.lessonDone ?? null]);
  if (b.studio) { await keepStudio(b.studio); if (b.studioNext !== undefined) await q1(`UPDATE user_prefs SET studio=$2 WHERE user_id=$1`, [user.id, b.studioNext ? b.studio : null]); else await q1(`UPDATE user_prefs SET studio=$2 WHERE user_id=$1 AND studio IS NOT NULL`, [user.id, b.studio]); }
  // A copy in a cookie lets the first paint use the right theme (no flash); it holds no personal data.
  if (b.theme) (await cookies()).set("tg_theme", b.theme, { path: "/", sameSite: "lax", secure: env().APP_BASE_URL.startsWith("https://"), maxAge: 31536000 });
  return r;
});
