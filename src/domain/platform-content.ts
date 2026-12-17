import { z } from "zod";
import { q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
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

/**
 * Validates platform-specific content for the destination account's platform. Options are part of the
 * approved content (hashed and locked on approval). Unknown keys are rejected.
 */
export async function validatePlatformOptions(workspaceId: string, connectionId: string, mediaAssetId: string | null, raw: Record<string, unknown>): Promise<Record<string, unknown>> {
  const conn = await q1<{ provider: string }>(`SELECT provider FROM social_connections WHERE workspace_id=$1 AND id=$2`, [workspaceId, connectionId]);
  if (!conn) throw notFound("Connected account");
  const media = mediaAssetId ? await q1<{ kind: string; width: number | null; height: number | null; duration_ms: number | null }>(`SELECT kind, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND id=$2`, [workspaceId, mediaAssetId]) : null;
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
  if (Object.keys(raw).length) throw new AppError("PLATFORM_OPTIONS_UNSUPPORTED", `This ${conn.provider} account takes no platform options`, 422);
  if (conn.provider === "linkedin" || conn.provider === "mock") {
    const kind = media ? (media.kind.includes("video") ? "video" : media.kind === "rendered_document" ? "document" : "image") : "text";
    const r = checkForPlatform("linkedin", "", [], kind);
    if (!r.ok) throw new AppError("PLATFORM_CONTENT_INVALID", r.errors.join("; "), 422);
  }
  return {};
}
