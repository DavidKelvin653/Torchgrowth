import { authed, limit } from "@/lib/api";
import { env } from "@/lib/env";
import { notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { meetingFile, meetingsOf } from "@/network/meetings";

/** One meeting for the person's own calendar, which also rings when Torch is closed. Only for somebody who said they come. */
export const GET = authed(async ({ req, user }) => {
  await limit(user, "meeting calendar", 60, 3600); const id = req.nextUrl.searchParams.get("id"), m = (await studiosOn()) ? (await meetingsOf(user.id)).find((x) => x.id === id && x.on) : undefined; if (!m) throw notFound("Meeting");
  return new Response(meetingFile(m, `${env().APP_BASE_URL.replace(/\/$/, "")}/network?view=groups&g=${m.group}`), { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="meeting.ics"', "cache-control": "no-store" } });
});
