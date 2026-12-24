import { authed, body } from "@/lib/api";
import { LimitInput, setLimits } from "@/domain/hosting";

/** Installation owner only (INSTALLATION in roles.ts). */
export const POST = authed(async ({ req, user }) => { await setLimits(user.id, await body(req, LimitInput)); return { ok: true }; });
