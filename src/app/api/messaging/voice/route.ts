import { authed, limit, wsOf } from "@/lib/api";
import { saveVoice } from "@/messaging/voice";

/** Owner only: it uses the owner's AI provider and money. */
export const POST = authed(async ({ req, user }) => { const ws = await wsOf(req, user); await limit(user, "voice settings", 60, 3600); await saveVoice(ws.id, user.id, await req.json().catch(() => null)); return { ok: true }; });
