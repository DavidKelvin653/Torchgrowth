import { authed, limit } from "@/lib/api";
import { env } from "@/lib/env";
import { notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { routineRow } from "@/rise/routine";
import { calendarFile } from "@/rise/schedule";

/** For the phone's own calendar, which also rings when Torch is closed or the phone is offline. */
export const GET = authed(async ({ user }) => {
  await limit(user, "rise calendar", 60, 3600); const r = (await studiosOn()) ? await routineRow(user.id) : undefined; if (!r) throw notFound("Routine");
  return new Response(calendarFile(r, `${env().APP_BASE_URL}/rise`), { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="torchrise.ics"', "cache-control": "no-store" } });
});
