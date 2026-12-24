import { authed, limit, wsOf } from "@/lib/api";
import { globalSearch } from "@/domain/search";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "search", 600, 600);
  return { hits: await globalSearch(ws.id, req.nextUrl.searchParams.get("q") ?? "", 4) };
});
