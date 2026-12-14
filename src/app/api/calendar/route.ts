import { authed, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { calendarItems } from "@/lib/queries";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const from = new Date(req.nextUrl.searchParams.get("from") ?? "");
  const to = new Date(req.nextUrl.searchParams.get("to") ?? "");
  if (isNaN(+from) || isNaN(+to) || to <= from || +to - +from > 93 * 864e5) throw new AppError("BAD_RANGE", "Provide from/to ISO dates spanning at most 93 days", 422);
  return calendarItems(ws.id, from, to);
});
