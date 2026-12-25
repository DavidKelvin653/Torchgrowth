import { z } from "zod";
import { authed } from "@/lib/api";
import { requireWorkspace } from "@/lib/workspace";
import { readMedia } from "@/messaging/meta";
import { assertMyMedia } from "@/domain/mine";

/** A picture or voice note from a customer, for members of that brand only. */
export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await requireWorkspace(user.id, req.nextUrl.searchParams.get("ws"), undefined, true), id = z.string().uuid().parse(params.id);
  if (ws.role === "staff") await assertMyMedia(ws.id, user.id, id);
  const f = await readMedia(ws.id, id);
  return new Response(new Uint8Array(f.data), { headers: { "content-type": f.type, "content-length": String(f.data.length), "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
});
