import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { authForDispatch } from "@/domain/connections";
import { q1 } from "@/lib/db";
import { TikTokAdapter } from "@/providers/tiktok/adapter";
import { getProvider } from "@/providers/registry";
import { ProviderError } from "@/providers/types";

// Live creator info for the TikTok posting screen (TikTok requires the latest values when the page is rendered).
export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "tiktok creator info", 60, 3600);
  const connectionId = z.string().uuid().parse(req.nextUrl.searchParams.get("connectionId"));
  const c = await q1<{ author_urn: string }>(`SELECT author_urn FROM social_connections WHERE workspace_id=$1 AND id=$2 AND provider='tiktok'`, [ws.id, connectionId]);
  if (!c) throw new AppError("NOT_FOUND", "TikTok account not found", 404);
  const { auth } = await authForDispatch(ws.id, connectionId, c.author_urn);
  try {
    const info = await (getProvider("tiktok") as TikTokAdapter).creatorInfo(auth);
    return { nickname: info.creator_nickname ?? null, username: info.creator_username ?? null, privacyOptions: info.privacy_level_options ?? [], commentDisabled: Boolean(info.comment_disabled),
      duetDisabled: Boolean(info.duet_disabled), stitchDisabled: Boolean(info.stitch_disabled), maxDurationSec: info.max_video_post_duration_sec ?? null, canPost: true, reason: null };
  } catch (e) {
    if (e instanceof ProviderError && (e.kind === "rate_limited" || e.kind === "permission")) return { canPost: false, reason: e.message };
    throw e instanceof ProviderError ? new AppError("TIKTOK_UNAVAILABLE", e.message, 502) : e;
  }
});
