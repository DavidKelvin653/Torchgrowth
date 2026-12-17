import { env } from "@/lib/env";
import { consumeQuota } from "@/lib/quota";
import { AppError } from "@/lib/errors";
import { youtubeApiBase } from "../oauth";
import type { ConnectionAuth } from "../types";

/** Read-only YouTube Data API calls used by tracking bots. Each list call costs 1 quota unit. */
async function get<T>(auth: ConnectionAuth, path: string): Promise<T> {
  await consumeQuota("youtube", auth.connectionId, 1, env().YOUTUBE_DAILY_QUOTA);
  const res = await fetch(`${youtubeApiBase()}/youtube/v3/${path}`, { headers: { Authorization: `Bearer ${auth.accessToken}` }, signal: AbortSignal.timeout(30000) });
  if (res.status === 401) throw new AppError("REAUTH_REQUIRED", "YouTube rejected the token", 401);
  if (res.status === 403) {
    const j = (await res.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[] } };
    const reason = j.error?.errors?.[0]?.reason ?? "forbidden";
    throw new AppError(/quota/i.test(reason) ? "QUOTA_EXHAUSTED" : "PERMISSION_RESTRICTED", `YouTube refused the request (${reason})`, 403);
  }
  if (!res.ok) throw new AppError("YOUTUBE_ERROR", `YouTube request failed (${res.status})`, 502);
  return (await res.json()) as T;
}

export type YtVideo = { id: string; snippet?: { title?: string; description?: string; tags?: string[]; publishedAt?: string; channelTitle?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } };

export const ytMostPopular = (auth: ConnectionAuth, regionCode: string, categoryId?: string) =>
  get<{ items?: YtVideo[] }>(auth, `videos?part=snippet,statistics&chart=mostPopular&maxResults=50&regionCode=${encodeURIComponent(regionCode)}${categoryId ? `&videoCategoryId=${encodeURIComponent(categoryId)}` : ""}`);

export const ytChannels = (auth: ConnectionAuth, ids: string[]) =>
  get<{ items?: { id: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string; videoCount?: string; viewCount?: string; hiddenSubscriberCount?: boolean }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }>(
    auth, `channels?part=snippet,statistics,contentDetails&id=${ids.map(encodeURIComponent).join(",")}&maxResults=50`);

export const ytPlaylistItems = (auth: ConnectionAuth, playlistId: string, max = 5) =>
  get<{ items?: { contentDetails?: { videoId?: string; videoPublishedAt?: string }; snippet?: { title?: string } }[] }>(auth, `playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(playlistId)}&maxResults=${max}`);

export const ytVideos = (auth: ConnectionAuth, ids: string[]) =>
  get<{ items?: YtVideo[] }>(auth, `videos?part=snippet,statistics&id=${ids.map(encodeURIComponent).join(",")}`);

export const ytCommentThreads = (auth: ConnectionAuth, videoId: string) =>
  get<{ items?: { id: string; snippet?: { totalReplyCount?: number; topLevelComment?: { snippet?: { textOriginal?: string; authorDisplayName?: string; publishedAt?: string; likeCount?: number } } } }[] }>(
    auth, `commentThreads?part=snippet&videoId=${encodeURIComponent(videoId)}&maxResults=50&order=time&textFormat=plainText`);

/** Resolves a public channel by @handle (1 quota unit). */
export const ytChannelByHandle = (auth: ConnectionAuth, handle: string) =>
  get<{ items?: { id: string; snippet?: { title?: string } }[] }>(auth, `channels?part=snippet&forHandle=${encodeURIComponent(handle.startsWith("@") ? handle : `@${handle}`)}`);
