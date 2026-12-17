import { z } from "zod";
import { authed, body, limit, wsOf } from "@/lib/api";
import { q, q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { readAuth } from "@/domain/bots/util";
import { ytChannelByHandle, ytChannels } from "@/providers/youtube/read";

// Adds a public YouTube channel to watch. Resolved through the official API (needs your YouTube connection).
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "competitor add", 30, 3600);
  const b = await body(req, z.object({ channel: z.string().trim().min(2).max(100), label: z.string().trim().max(80).optional() }));
  const auth = await readAuth(ws.id, "youtube");
  if (!auth) throw new AppError("NEEDS_YOUTUBE", "Connect and confirm a YouTube account first: competitor channels are looked up through the official YouTube API", 409);
  const isId = /^UC[A-Za-z0-9_-]{22}$/.test(b.channel);
  const r = isId ? await ytChannels(auth, [b.channel]) : await ytChannelByHandle(auth, b.channel.replace(/^https?:\/\/(www\.)?youtube\.com\//, ""));
  const ch = r.items?.[0];
  if (!ch) throw new AppError("CHANNEL_NOT_FOUND", "No public YouTube channel found for that handle or ID", 404);
  const row = await q1<{ id: string }>(`INSERT INTO competitors(workspace_id, platform, external_id, label) VALUES ($1,'youtube',$2,$3) ON CONFLICT (workspace_id, platform, external_id) DO UPDATE SET label=EXCLUDED.label RETURNING id`,
    [ws.id, ch.id, b.label || ch.snippet?.title || b.channel]);
  await audit({ workspaceId: ws.id, actor: `user:${user.id}`, action: "competitor.add", entityType: "competitor", entityId: row!.id });
  return { id: row!.id, channelId: ch.id, title: ch.snippet?.title };
});

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  return { competitors: await q(`SELECT * FROM competitors WHERE workspace_id=$1 ORDER BY created_at`, [ws.id]) };
});
