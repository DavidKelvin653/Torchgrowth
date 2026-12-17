import { z } from "zod";
import { q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { validateInstagramOptions } from "@/providers/instagram/adapter";
import { validateTikTokOptions } from "@/providers/tiktok/adapter";
import { validateYouTubeOptions } from "@/providers/youtube/adapter";
import { checkForPlatform } from "@/providers/platforms";

const YouTubeOpts = z.object({
  title: z.string().trim().min(1).max(100),
  privacyStatus: z.enum(["public", "unlisted", "private"]),
  madeForKids: z.boolean(),
  format: z.enum(["short", "video"]),
  categoryId: z.string().regex(/^\d{1,3}$/).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  containsSyntheticMedia: z.boolean().optional(),
  thumbnailAssetId: z.string().uuid().optional(),
}).strict();

const InstagramOpts = z.object({
  mediaType: z.enum(["IMAGE", "REELS", "CAROUSEL"]),
  shareToFeed: z.boolean().optional(),
  altText: z.string().trim().max(1000).optional(),
  thumbnailAssetId: z.string().uuid().optional(),
  carouselAssetIds: z.array(z.string().uuid()).max(19).optional(),
  thumbOffsetMs: z.number().int().min(0).max(15 * 60_000).optional(),
}).strict();

type AssetDims = { kind: string; width: number | null; height: number | null; duration_ms: number | null; byte_size: string };
const dims = (a: AssetDims) => ({ kind: a.kind, width: a.width, height: a.height, durationMs: a.duration_ms, byteSize: Number(a.byte_size) });

/**
 * Validates platform-specific content for the destination account's platform. Options are part of the
 * approved content (hashed and locked on approval). Unknown keys are rejected.
 */
export async function validatePlatformOptions(workspaceId: string, connectionId: string, mediaAssetId: string | null, raw: Record<string, unknown>): Promise<Record<string, unknown>> {
  const conn = await q1<{ provider: string }>(`SELECT provider FROM social_connections WHERE workspace_id=$1 AND id=$2`, [workspaceId, connectionId]);
  if (!conn) throw notFound("Connected account");
  const media = mediaAssetId ? await q1<AssetDims>(`SELECT kind, width, height, duration_ms, byte_size FROM assets WHERE workspace_id=$1 AND id=$2`, [workspaceId, mediaAssetId]) : null;
  if (conn.provider === "youtube") {
    const parsed = YouTubeOpts.safeParse(raw);
    if (!parsed.success) throw new AppError("YOUTUBE_OPTIONS_INVALID", parsed.error.issues.map((i) => `${i.path.join(".") || "options"}: ${i.message}`).join("; "), 422);
    if (!media || !media.kind.includes("video")) throw new AppError("YOUTUBE_NEEDS_VIDEO", "A YouTube post needs a video", 422);
    const problems = validateYouTubeOptions(parsed.data, { width: media.width, height: media.height, durationMs: media.duration_ms });
    if (problems.length) throw new AppError("YOUTUBE_OPTIONS_INVALID", problems.join("; "), 422);
    if (parsed.data.thumbnailAssetId) {
      const t = await q1<{ kind: string }>(`SELECT kind FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`, [workspaceId, parsed.data.thumbnailAssetId]);
      if (!t || !t.kind.includes("image")) throw new AppError("YOUTUBE_THUMBNAIL_INVALID", "The thumbnail must be an image in this workspace", 422);
    }
    return parsed.data;
  }
  if (conn.provider === "instagram") {
    const parsed = InstagramOpts.safeParse(raw);
    if (!parsed.success) throw new AppError("INSTAGRAM_OPTIONS_INVALID", parsed.error.issues.map((i) => `${i.path.join(".") || "options"}: ${i.message}`).join("; "), 422);
    const o = parsed.data;
    const items: AssetDims[] = [];
    for (const id of o.carouselAssetIds ?? []) {
      if (id === mediaAssetId || (o.carouselAssetIds ?? []).indexOf(id) !== (o.carouselAssetIds ?? []).lastIndexOf(id)) throw new AppError("INSTAGRAM_OPTIONS_INVALID", "Each carousel item can be used once", 422);
      const a = await q1<AssetDims>(`SELECT kind, width, height, duration_ms, byte_size FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL AND validation_status='VALID'`, [workspaceId, id]);
      if (!a || !(a.kind.includes("image") || a.kind.includes("video"))) throw new AppError("INSTAGRAM_OPTIONS_INVALID", "Carousel items must be images or videos in this workspace", 422);
      items.push(a);
    }
    const problems = validateInstagramOptions(o, media ? dims(media) : null, items.map(dims));
    if (problems.length) throw new AppError("INSTAGRAM_OPTIONS_INVALID", problems.join("; "), 422);
    if (o.thumbnailAssetId) {
      const t = await q1<{ kind: string }>(`SELECT kind FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`, [workspaceId, o.thumbnailAssetId]);
      if (!t || !t.kind.includes("image")) throw new AppError("INSTAGRAM_OPTIONS_INVALID", "The Reel cover must be an image in this workspace", 422);
    }
    return o;
  }
  if (conn.provider === "tiktok") {
    const parsed = z.object({
      mode: z.enum(["direct", "inbox", "manual"]),
      privacyLevel: z.enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]).optional(),
      allowComment: z.boolean(), allowDuet: z.boolean(), allowStitch: z.boolean(),
      commercial: z.boolean(), yourBrand: z.boolean(), brandedContent: z.boolean(),
      isAigc: z.boolean().optional(), coverTimestampMs: z.number().int().min(0).max(600_000).optional(), consent: z.boolean(),
    }).strict().safeParse(raw);
    if (!parsed.success) throw new AppError("TIKTOK_OPTIONS_INVALID", parsed.error.issues.map((i) => `${i.path.join(".") || "options"}: ${i.message}`).join("; "), 422);
    const problems = validateTikTokOptions(parsed.data, media ? { kind: media.kind, durationMs: media.duration_ms } : null);
    if (problems.length) throw new AppError("TIKTOK_OPTIONS_INVALID", problems.join("; "), 422);
    return parsed.data;
  }
  if (conn.provider === "facebook") {
    const parsed = z.object({ videoTitle: z.string().trim().min(1).max(255).optional() }).strict().safeParse(raw);
    if (!parsed.success) throw new AppError("FACEBOOK_OPTIONS_INVALID", parsed.error.issues.map((i) => `${i.path.join(".") || "options"}: ${i.message}`).join("; "), 422);
    if (media && !(media.kind.includes("image") || media.kind.includes("video"))) throw new AppError("PLATFORM_CONTENT_INVALID", "Facebook posts take text, one image or one video", 422);
    if (parsed.data.videoTitle && !media?.kind.includes("video")) throw new AppError("FACEBOOK_OPTIONS_INVALID", "A video title needs a video", 422);
    return parsed.data;
  }
  if (Object.keys(raw).length) throw new AppError("PLATFORM_OPTIONS_UNSUPPORTED", `This ${conn.provider} account takes no platform options`, 422);
  if (conn.provider === "linkedin" || conn.provider === "mock") {
    const kind = media ? (media.kind.includes("video") ? "video" : media.kind === "rendered_document" ? "document" : "image") : "text";
    const r = checkForPlatform("linkedin", "", [], kind);
    if (!r.ok) throw new AppError("PLATFORM_CONTENT_INVALID", r.errors.join("; "), 422);
  }
  return {};
}
