import { authed, body, wsOf } from "@/lib/api";
import { q, tx } from "@/lib/db";
import { createPost } from "@/domain/posts";
import { PostInput, resolveRevision } from "@/domain/post-input";

export const GET = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const status = req.nextUrl.searchParams.get("status");
  return {
    posts: await q(
      `SELECT p.id, p.status, p.status_reason, p.scheduled_at, p.campaign_id, p.created_at, r.caption, r.media_asset_id, c.display_name AS account
         FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections c ON c.id=p.connection_id
        WHERE p.workspace_id=$1 AND ($2::text IS NULL OR p.status=$2) ORDER BY p.created_at DESC LIMIT 100`,
      [ws.id, status],
    ),
  };
});

export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, PostInput);
  const revision = await resolveRevision(ws.id, b);
  const { post } = await tx((c) => createPost(c, { workspaceId: ws.id, connectionId: b.connectionId, productId: b.productId ?? null, userId: user.id, actor: `user:${user.id}`, revision }));
  return { id: post.id };
});
