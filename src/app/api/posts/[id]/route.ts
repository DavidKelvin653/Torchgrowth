import { authed, body, wsOf } from "@/lib/api";
import { q, q1, tx } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { editPost } from "@/domain/posts";
import { PostInput, resolveRevision } from "@/domain/post-input";

export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const post = await q1(`SELECT * FROM posts WHERE workspace_id=$1 AND id=$2`, [ws.id, params.id]);
  if (!post) throw notFound("Post");
  const revisions = await q(`SELECT * FROM post_revisions WHERE post_id=$1 ORDER BY revision_no DESC`, [params.id]);
  const attempts = await q(`SELECT id, attempt_no, state, http_status, error_code, redacted_error, provider_correlation, started_at, completed_at FROM publish_attempts WHERE post_id=$1 ORDER BY attempt_no`, [params.id]);
  const publication = await q1(`SELECT * FROM publications WHERE post_id=$1`, [params.id]);
  const transitions = await q(`SELECT from_state, to_state, reason, actor, at FROM post_transitions WHERE post_id=$1 ORDER BY at`, [params.id]);
  return { post, revisions, attempts, publication, transitions };
});

export const PATCH = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const b = await body(req, PostInput.omit({ connectionId: true }).extend({ connectionId: PostInput.shape.connectionId.optional() }));
  const existing = await q1<{ connection_id: string; product_id: string | null }>(`SELECT connection_id, product_id FROM posts WHERE workspace_id=$1 AND id=$2`, [ws.id, params.id]);
  if (!existing) throw notFound("Post");
  const revision = await resolveRevision(ws.id, { ...b, connectionId: existing.connection_id, productId: b.productId === undefined ? existing.product_id : b.productId });
  const rev = await tx((c) => editPost(c, ws.id, params.id, revision, user.id));
  return { revisionId: rev.id };
});
