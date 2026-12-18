import { authed, limit, wsOf } from "@/lib/api";
import { searchMentions } from "@/agents/mentions";

// Autocomplete for @mentions in the Arena. Read-only; results are limited to the current brand (plus the brands the user belongs to, marked unavailable).
export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "mention search", 1200, 3600);
  return { items: await searchMentions({ workspaceId: ws.id, userId: user.id }, req.nextUrl.searchParams.get("q") ?? "") };
});
