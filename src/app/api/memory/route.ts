import { authed, body, wsOf } from "@/lib/api";
import { listMemories, MemoryInput, remember } from "@/agents/memory";

export const GET = authed(async ({ req, user }) => ({ memories: await listMemories((await wsOf(req, user)).id, req.nextUrl.searchParams.get("kind") ?? undefined) }));
// Owner-entered memory (highest trust): preferences, business facts, decisions.
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, MemoryInput);
  return remember(ws.id, { ...b, source: "owner", importance: Math.max(b.importance, 3) });
});
